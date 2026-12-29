//! Merging duplicates (spec 7.2): one record stays and takes everything of the other,
//! with the values the user chose. Each merge is one step of the history; the first
//! one of a session makes a copy of the tree first.

use super::TreeFile;
use super::checks::forget_dismissed;
use super::clans::{holders, merge_person_clans};
use super::duplicates::{DuplicateKind, forget_not_duplicates, record_exists, record_missing};
use super::events::clear_event;
use super::families::is_ancestor;
use super::history::{Action, ChangeLabel, Edit};
use super::people::{MAIN_KIND, main_name, now};
use super::tasks::{TaskLink, move_task_links};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Params};
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};

text_enum!(
    /// Whose value stays: the record that stays, or the other one.
    MergeSide {
        Keep = "keep",
        Other = "other",
    }
);

text_enum!(
    /// Like `MergeSide`, or both (notes; births and deaths).
    MergeBoth {
        Keep = "keep",
        Other = "other",
        Both = "both",
    }
);

/// What stays when two people are merged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonMerge {
    pub name: MergeSide,
    pub sex: MergeSide,
    pub living: MergeSide,
    pub photo: MergeSide,
    pub note: MergeBoth,
    pub birth: MergeBoth,
    pub death: MergeBoth,
}

/// What stays when two places are merged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceMerge {
    pub name: MergeSide,
    pub kind: MergeSide,
    pub parent: MergeSide,
    pub coordinates: MergeSide,
    pub note: MergeBoth,
}

/// What stays when two sources are merged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceMerge {
    pub title: MergeSide,
    pub author: MergeSide,
    pub publication: MergeSide,
    pub repository: MergeSide,
    pub note: MergeBoth,
}

fn refused(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

fn pick<T>(side: MergeSide, keep: T, other: T) -> T {
    match side {
        MergeSide::Keep => keep,
        MergeSide::Other => other,
    }
}

/// Two notes (HTML) as chosen; both together one after the other.
pub(super) fn notes(choice: MergeBoth, keep: String, other: String) -> String {
    match choice {
        MergeBoth::Keep => keep,
        MergeBoth::Other => other,
        MergeBoth::Both if other.trim().is_empty() || other == keep => keep,
        MergeBoth::Both if keep.trim().is_empty() => other,
        MergeBoth::Both => format!("{keep}\n{other}"),
    }
}

fn ids(conn: &Connection, sql: &str, params: impl Params) -> AppResult<Vec<i64>> {
    Ok(conn
        .prepare(sql)?
        .query_map(params, |row| row.get(0))?
        .collect::<Result<_, _>>()?)
}

/// Points every row of `table` whose `column` is `from` to `to`.
fn repoint(
    edit: &mut Edit<'_>,
    table: &'static str,
    column: &'static str,
    from: i64,
    to: i64,
) -> AppResult<()> {
    let rows = ids(
        edit.conn(),
        &format!("SELECT id FROM {table} WHERE {column} = ?1 ORDER BY id"),
        [from],
    )?;
    for id in rows {
        edit.update(table, id, &[(column, to.into())])?;
    }
    Ok(())
}

/// Moves the media links of one record to another; a media item linked with both stays
/// linked once (with the mark on a photo, if one of them had it).
fn move_media_links(
    edit: &mut Edit<'_>,
    column: &'static str,
    from: i64,
    to: i64,
) -> AppResult<()> {
    let links = |conn: &Connection, owner: i64| -> AppResult<Vec<(i64, i64, Option<String>)>> {
        Ok(conn
            .prepare(&format!(
                "SELECT id, media_id, tag FROM media_link WHERE {column} = ?1 ORDER BY id"
            ))?
            .query_map([owner], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<Result<_, _>>()?)
    };
    let existing: HashMap<i64, (i64, Option<String>)> = links(edit.conn(), to)?
        .into_iter()
        .map(|(id, media, tag)| (media, (id, tag)))
        .collect();
    for (id, media, tag) in links(edit.conn(), from)? {
        match existing.get(&media) {
            Some((kept, kept_tag)) => {
                if kept_tag.is_none() && tag.is_some() {
                    edit.update("media_link", *kept, &[("tag", tag.into())])?;
                }
                edit.delete("media_link", id)?;
            }
            None => edit.update("media_link", id, &[(column, to.into())])?,
        }
    }
    Ok(())
}

/// Moves everything of one couple into another with the same partners. Returns the
/// children who were in both.
fn merge_family_into(edit: &mut Edit<'_>, from: i64, into: i64) -> AppResult<Vec<i64>> {
    // Each child has a relation with partner 1 and one with partner 2.
    let swapped: bool = edit.conn().query_row(
        "SELECT a.partner1_id IS NOT b.partner1_id FROM family a, family b
         WHERE a.id = ?1 AND b.id = ?2",
        [from, into],
        |row| row.get(0),
    )?;
    type Row = (i64, i64, [String; 4]);
    let children: Vec<Row> = edit
        .conn()
        .prepare(
            "SELECT id, person_id, relation1, relation2, inherit1, inherit2
             FROM family_child WHERE family_id = ?1 ORDER BY id",
        )?
        .query_map([from], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                [row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?],
            ))
        })?
        .collect::<Result<_, _>>()?;
    let kept: Vec<i64> = ids(
        edit.conn(),
        "SELECT person_id FROM family_child WHERE family_id = ?1",
        [into],
    )?;
    let mut dropped = Vec::new();
    for (id, person, [relation1, relation2, inherit1, inherit2]) in children {
        if kept.contains(&person) {
            edit.delete("family_child", id)?;
            dropped.push(person);
            continue;
        }
        let mut values = vec![("family_id", Value::from(into))];
        if swapped {
            values.extend([
                ("relation1", Value::Text(relation2)),
                ("relation2", Value::Text(relation1)),
                ("inherit1", Value::Text(inherit2)),
                ("inherit2", Value::Text(inherit1)),
            ]);
        }
        edit.update("family_child", id, &values)?;
    }
    repoint(edit, "event", "family_id", from, into)?;
    repoint(edit, "citation", "family_id", from, into)?;
    move_media_links(edit, "family_id", from, into)?;
    let row = |id: i64| -> AppResult<(String, String)> {
        Ok(edit
            .conn()
            .query_row("SELECT kind, note FROM family WHERE id = ?1", [id], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?)
    };
    let (into_kind, into_note) = row(into)?;
    let (from_kind, from_note) = row(from)?;
    let kind = if into_kind == "unknown" {
        from_kind
    } else {
        into_kind
    };
    edit.update(
        "family",
        into,
        &[
            ("kind", Value::Text(kind)),
            (
                "note",
                Value::Text(notes(MergeBoth::Both, into_note, from_note)),
            ),
        ],
    )?;
    edit.delete("family", from)?;
    Ok(dropped)
}

/// Couples of a person with the same partners become one. Returns the children who were
/// in more than one of them.
fn merge_same_couples(edit: &mut Edit<'_>, person: i64) -> AppResult<Vec<i64>> {
    let families: Vec<(i64, Option<i64>, Option<i64>)> = edit
        .conn()
        .prepare(
            "SELECT id, partner1_id, partner2_id FROM family
             WHERE partner1_id = ?1 OR partner2_id = ?1 ORDER BY id",
        )?
        .query_map([person], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut by_partners: BTreeMap<(Option<i64>, Option<i64>), Vec<i64>> = BTreeMap::new();
    for (id, a, b) in families {
        by_partners
            .entry((a.min(b), a.max(b)))
            .or_default()
            .push(id);
    }
    let mut dropped = Vec::new();
    for same in by_partners.into_values() {
        if let Some((&into, rest)) = same.split_first() {
            for &from in rest {
                dropped.extend(merge_family_into(edit, from, into)?);
            }
        }
    }
    Ok(dropped)
}

struct PersonRow {
    sex: String,
    living: String,
    note: String,
    photo: Option<i64>,
    crop: Option<String>,
}

fn person_row(conn: &Connection, id: i64) -> AppResult<PersonRow> {
    Ok(conn.query_row(
        "SELECT sex, living, note, photo_id, photo_crop FROM person WHERE id = ?1",
        [id],
        |row| {
            Ok(PersonRow {
                sex: row.get(0)?,
                living: row.get(1)?,
                note: row.get(2)?,
                photo: row.get(3)?,
                crop: row.get(4)?,
            })
        },
    )?)
}

fn main_name_id(conn: &Connection, person: i64) -> AppResult<i64> {
    Ok(conn.query_row(
        &format!("SELECT id FROM person_name WHERE person_id = ?1 AND kind = '{MAIN_KIND}'"),
        [person],
        |row| row.get(0),
    )?)
}

fn event_ids_of(conn: &Connection, person: i64, kind: &str) -> AppResult<Vec<i64>> {
    ids(
        conn,
        "SELECT id FROM event WHERE person_id = ?1 AND kind = ?2 ORDER BY id",
        (person, kind),
    )
}

/// The births (or deaths) of the two people as chosen; only when both have some.
fn choose_events(
    edit: &mut Edit<'_>,
    keep: i64,
    other: i64,
    kind: &str,
    choice: MergeBoth,
) -> AppResult<()> {
    let kept = event_ids_of(edit.conn(), keep, kind)?;
    let others = event_ids_of(edit.conn(), other, kind)?;
    if kept.is_empty() || others.is_empty() {
        return Ok(());
    }
    let dropped = match choice {
        MergeBoth::Keep => others,
        MergeBoth::Other => kept,
        MergeBoth::Both => Vec::new(),
    };
    for event in dropped {
        clear_event(edit, event)?;
        edit.delete("event", event)?;
    }
    Ok(())
}

/// Moves the other relations of `from` to `to`; one with itself or twice goes.
fn move_associations(edit: &mut Edit<'_>, from: i64, to: i64) -> AppResult<()> {
    repoint(edit, "association", "person_id", from, to)?;
    repoint(edit, "association", "associate_id", from, to)?;
    type Row = (i64, i64, i64, String, String, Option<i64>);
    let rows: Vec<Row> = edit
        .conn()
        .prepare(
            "SELECT id, person_id, associate_id, role, custom_role, event_id FROM association
             WHERE person_id = ?1 OR associate_id = ?1 ORDER BY id",
        )?
        .query_map([to], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
            ))
        })?
        .collect::<Result<_, _>>()?;
    let mut seen = Vec::new();
    for (id, person, associate, role, custom_role, event) in rows {
        let same = (person, associate, role, custom_role, event);
        if person == associate || seen.contains(&same) {
            edit.delete("association", id)?;
        } else {
            seen.push(same);
        }
    }
    Ok(())
}

/// Gives `to` the labels of `from`.
fn move_labels(edit: &mut Edit<'_>, from: i64, to: i64) -> AppResult<()> {
    let kept = ids(
        edit.conn(),
        "SELECT label_id FROM person_label WHERE person_id = ?1",
        [to],
    )?;
    let links: Vec<(i64, i64)> = edit
        .conn()
        .prepare("SELECT id, label_id FROM person_label WHERE person_id = ?1 ORDER BY id")?
        .query_map([from], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, label) in links {
        if kept.contains(&label) {
            edit.delete("person_label", id)?;
        } else {
            edit.update("person_label", id, &[("person_id", to.into())])?;
        }
    }
    Ok(())
}

/// Moves the children rows of `from` to `to`; a couple with both keeps one.
fn move_child_rows(edit: &mut Edit<'_>, from: i64, to: i64) -> AppResult<()> {
    let rows: Vec<(i64, i64)> = edit
        .conn()
        .prepare("SELECT id, family_id FROM family_child WHERE person_id = ?1 ORDER BY id")?
        .query_map([from], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let kept = ids(
        edit.conn(),
        "SELECT family_id FROM family_child WHERE person_id = ?1",
        [to],
    )?;
    for (id, family) in rows {
        if kept.contains(&family) {
            edit.delete("family_child", id)?;
        } else {
            edit.update("family_child", id, &[("person_id", to.into())])?;
        }
    }
    Ok(())
}

/// Whether `inner` lies in `outer` (or is it).
fn place_inside(conn: &Connection, inner: i64, outer: i64) -> AppResult<bool> {
    let mut current = Some(inner);
    let mut steps = 0;
    while let Some(id) = current {
        if id == outer {
            return Ok(true);
        }
        current = conn
            .query_row("SELECT parent_id FROM place WHERE id = ?1", [id], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .optional()?
            .flatten();
        steps += 1;
        if steps > 10_000 {
            break;
        }
    }
    Ok(false)
}

impl TreeFile {
    /// The copy before the first merge of the session (spec 4.3, 7.2).
    fn backup_before_merge(&mut self) -> AppResult<()> {
        if self.merge_backup {
            return Ok(());
        }
        let conn = &self.conn;
        crate::backup::before_merge(&self.path, chrono::Local::now(), |target| {
            conn.execute("VACUUM INTO ?1", [target.to_string_lossy()])?;
            Ok(())
        })?;
        self.merge_backup = true;
        Ok(())
    }

    fn check_pair(&self, kind: DuplicateKind, keep: i64, other: i64) -> AppResult<()> {
        if keep == other {
            return Err(refused("a record cannot be merged with itself"));
        }
        for id in [keep, other] {
            if !record_exists(&self.conn, kind, id)? {
                return Err(record_missing(kind, id));
            }
        }
        Ok(())
    }

    /// Merges `other` into `keep` (spec 7.2): `keep` stays with the chosen values and
    /// everything of both.
    pub fn merge_people(&mut self, keep: i64, other: i64, choice: PersonMerge) -> AppResult<()> {
        self.check_pair(DuplicateKind::Person, keep, other)?;
        let partners: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM family WHERE (partner1_id = ?1 AND partner2_id = ?2)
                                                 OR (partner1_id = ?2 AND partner2_id = ?1))",
            [keep, other],
            |row| row.get(0),
        )?;
        if partners {
            return Err(refused("partners cannot be merged"));
        }
        if is_ancestor(&self.conn, keep, other)? || is_ancestor(&self.conn, other, keep)? {
            return Err(refused("a person cannot be merged with an ancestor"));
        }
        let subject = main_name(&self.conn, pick(choice.name, keep, other))?.short();
        self.backup_before_merge()?;
        self.edit(ChangeLabel::new(Action::MergePeople, subject), |edit| {
            let conn = edit.conn();
            let clans = holders(conn)?;
            let kept = person_row(conn, keep)?;
            let merged = person_row(conn, other)?;
            // The chosen photo, or the only one.
            let (photo, crop) = match pick(choice.photo, &kept, &merged) {
                chosen if chosen.photo.is_some() => (chosen.photo, chosen.crop.clone()),
                _ if kept.photo.is_some() => (kept.photo, kept.crop.clone()),
                _ => (merged.photo, merged.crop.clone()),
            };
            edit.update(
                "person",
                keep,
                &[
                    (
                        "sex",
                        Value::Text(pick(choice.sex, &kept.sex, &merged.sex).clone()),
                    ),
                    (
                        "living",
                        Value::Text(pick(choice.living, &kept.living, &merged.living).clone()),
                    ),
                    (
                        "note",
                        Value::Text(notes(choice.note, kept.note, merged.note)),
                    ),
                    ("photo_id", photo.into()),
                    ("photo_crop", crop.into()),
                    ("updated_at", now().into()),
                ],
            )?;

            // The chosen main name stays; the other becomes an alias unless the same.
            let (stay, drop) = pick(
                choice.name,
                (
                    main_name_id(edit.conn(), keep)?,
                    main_name_id(edit.conn(), other)?,
                ),
                (
                    main_name_id(edit.conn(), other)?,
                    main_name_id(edit.conn(), keep)?,
                ),
            );
            let fields = |person| main_name(edit.conn(), person);
            if fields(keep)? == fields(other)? {
                repoint(edit, "citation", "name_id", drop, stay)?;
                edit.delete("person_name", drop)?;
            } else {
                edit.update(
                    "person_name",
                    drop,
                    &[
                        ("kind", Value::Text("alias".into())),
                        ("person_id", keep.into()),
                    ],
                )?;
            }
            edit.update("person_name", stay, &[("person_id", keep.into())])?;
            repoint(edit, "person_name", "person_id", other, keep)?;

            choose_events(edit, keep, other, "birth", choice.birth)?;
            choose_events(edit, keep, other, "death", choice.death)?;
            repoint(edit, "event", "person_id", other, keep)?;
            repoint(edit, "citation", "person_id", other, keep)?;
            move_media_links(edit, "person_id", other, keep)?;

            repoint(edit, "family", "partner1_id", other, keep)?;
            repoint(edit, "family", "partner2_id", other, keep)?;
            move_child_rows(edit, other, keep)?;
            let dropped = merge_same_couples(edit, keep)?;
            merge_person_clans(edit, &clans, keep, other, &dropped)?;

            move_associations(edit, other, keep)?;
            move_labels(edit, other, keep)?;
            move_task_links(edit, TaskLink::Person, other, keep)?;
            repoint(edit, "tree_setting", "main_person_id", other, keep)?;
            forget_dismissed(edit, other)?;
            forget_not_duplicates(edit, DuplicateKind::Person, other)?;
            edit.delete("person", other)
        })
    }

    /// Merges place `other` into `keep`.
    pub fn merge_places(&mut self, keep: i64, other: i64, choice: PlaceMerge) -> AppResult<()> {
        self.check_pair(DuplicateKind::Place, keep, other)?;
        if place_inside(&self.conn, keep, other)? || place_inside(&self.conn, other, keep)? {
            return Err(refused("a place cannot be merged with a place inside it"));
        }
        type Row = (
            String,
            String,
            Option<i64>,
            Option<f64>,
            Option<f64>,
            String,
        );
        let row = |id: i64| -> AppResult<Row> {
            Ok(self.conn.query_row(
                "SELECT name, kind, parent_id, latitude, longitude, note FROM place WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )?)
        };
        let (kept, merged) = (row(keep)?, row(other)?);
        let name = pick(choice.name, &kept.0, &merged.0).clone();
        let dropped_name = pick(choice.name, &merged.0, &kept.0).clone();
        self.backup_before_merge()?;
        self.edit(
            ChangeLabel::new(Action::MergePlaces, name.clone()),
            |edit| {
                repoint(edit, "place", "parent_id", other, keep)?;
                repoint(edit, "event", "place_id", other, keep)?;
                repoint(edit, "media", "place_id", other, keep)?;
                move_media_links(edit, "place_id", other, keep)?;
                repoint(edit, "place_name", "place_id", other, keep)?;
                if dropped_name.trim().to_lowercase() != name.trim().to_lowercase() {
                    edit.insert(
                        "place_name",
                        &[
                            ("place_id", keep.into()),
                            ("name", Value::Text(dropped_name.clone())),
                        ],
                    )?;
                }
                let (latitude, longitude) =
                    pick(choice.coordinates, (kept.3, kept.4), (merged.3, merged.4));
                edit.update(
                    "place",
                    keep,
                    &[
                        ("name", Value::Text(name.clone())),
                        (
                            "kind",
                            Value::Text(pick(choice.kind, &kept.1, &merged.1).clone()),
                        ),
                        ("parent_id", pick(choice.parent, kept.2, merged.2).into()),
                        ("latitude", latitude.into()),
                        ("longitude", longitude.into()),
                        (
                            "note",
                            Value::Text(notes(choice.note, kept.5.clone(), merged.5.clone())),
                        ),
                    ],
                )?;
                forget_not_duplicates(edit, DuplicateKind::Place, other)?;
                edit.delete("place", other)
            },
        )
    }

    /// Merges source `other` into `keep`.
    pub fn merge_sources(&mut self, keep: i64, other: i64, choice: SourceMerge) -> AppResult<()> {
        self.check_pair(DuplicateKind::Source, keep, other)?;
        type Row = (String, String, String, Option<i64>, String);
        let row = |id: i64| -> AppResult<Row> {
            Ok(self.conn.query_row(
                "SELECT title, author, publication, repository_id, note FROM source WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )?)
        };
        let (kept, merged) = (row(keep)?, row(other)?);
        let title = pick(choice.title, &kept.0, &merged.0).clone();
        self.backup_before_merge()?;
        self.edit(
            ChangeLabel::new(Action::MergeSources, title.clone()),
            |edit| {
                repoint(edit, "citation", "source_id", other, keep)?;
                move_media_links(edit, "source_id", other, keep)?;
                move_task_links(edit, TaskLink::Source, other, keep)?;
                edit.update(
                    "source",
                    keep,
                    &[
                        ("title", Value::Text(title.clone())),
                        (
                            "author",
                            Value::Text(pick(choice.author, &kept.1, &merged.1).clone()),
                        ),
                        (
                            "publication",
                            Value::Text(pick(choice.publication, &kept.2, &merged.2).clone()),
                        ),
                        (
                            "repository_id",
                            pick(choice.repository, kept.3, merged.3).into(),
                        ),
                        (
                            "note",
                            Value::Text(notes(choice.note, kept.4.clone(), merged.4.clone())),
                        ),
                    ],
                )?;
                forget_not_duplicates(edit, DuplicateKind::Source, other)?;
                edit.delete("source", other)
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::clans::tests::{clan, clans_of, man, son};
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::events::{EventData, EventKind, PlaceRef};
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::people::{OtherNameKind, PersonData, Sex};
    use crate::tree::places::PlaceKind;
    use crate::tree::places::tests::{event_at, place};
    use crate::tree::sources::SourceData;

    fn in_year(kind: EventKind, in_year: i32) -> EventData {
        EventData {
            date: Some(date(DateKind::Plain, year(in_year))),
            ..EventData::new(kind)
        }
    }

    fn all_keep() -> PersonMerge {
        PersonMerge {
            name: MergeSide::Keep,
            sex: MergeSide::Keep,
            living: MergeSide::Keep,
            photo: MergeSide::Keep,
            note: MergeBoth::Keep,
            birth: MergeBoth::Keep,
            death: MergeBoth::Keep,
        }
    }

    fn count(tree: &TreeFile, sql: &str) -> i64 {
        tree.conn.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn merged_people_keep_the_chosen_values_and_everything_else() {
        let (dir, mut tree) = new_tree();
        let mut ivan_data = person("Иван", "Петров");
        ivan_data.events = vec![in_year(EventKind::Birth, 1890)];
        ivan_data.note = "<p>А</p>".into();
        let ivan = tree.create_person(ivan_data).unwrap();
        let mut latin_data: PersonData = person("Ivan", "Petrov");
        latin_data.sex = Sex::Male;
        latin_data.events = vec![
            in_year(EventKind::Birth, 1891),
            in_year(EventKind::Death, 1950),
        ];
        latin_data.note = "<p>Б</p>".into();
        let latin = tree.create_person(latin_data).unwrap();
        let maria = tree.create_person(person("Мария", "Петрова")).unwrap();
        let anna = tree.create_person(person("Анна", "Петрова")).unwrap();
        let godfather = tree.create_person(person("Стоян", "Илиев")).unwrap();
        let source = tree
            .create_source(SourceData {
                title: "Регистър".into(),
                author: String::new(),
                publication: String::new(),
                repository: None,
                note: String::new(),
            })
            .unwrap();
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, kind, partner1_id, partner2_id) VALUES (1, 'marriage', {latin}, {maria});
                 INSERT INTO family_child (family_id, person_id) VALUES (1, {anna});
                 INSERT INTO citation (source_id, person_id, page) VALUES ({source}, {latin}, 'с. 5');
                 INSERT INTO label (id, name, color) VALUES (1, 'А', 'red'), (2, 'Б', 'blue');
                 INSERT INTO person_label (person_id, label_id) VALUES ({ivan}, 1), ({latin}, 1), ({latin}, 2);
                 INSERT INTO association (person_id, associate_id, role) VALUES ({latin}, {godfather}, 'godparent');
                 INSERT INTO media_file (id, sha256, size, mime) VALUES (1, x'01', 1, 'image/jpeg');
                 INSERT INTO media (id, file_id, kind, file_name, added_at) VALUES (1, 1, 'photo', 'a.jpg', 0);
                 INSERT INTO media_link (media_id, person_id, tag) VALUES (1, {ivan}, NULL), (1, {latin}, '1,2,3,4');
                 UPDATE tree_setting SET main_person_id = {latin};"
            ))
            .unwrap();

        tree.merge_people(
            ivan,
            latin,
            PersonMerge {
                sex: MergeSide::Other,
                note: MergeBoth::Both,
                death: MergeBoth::Both,
                ..all_keep()
            },
        )
        .unwrap();
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::MergePeople, "Иван Петров"))
        );
        let merged = tree.get_person(ivan).unwrap();
        assert_eq!(merged.data.sex, Sex::Male);
        assert_eq!(merged.data.note, "<p>А</p>\n<p>Б</p>");
        assert_eq!(merged.data.name.given, "Иван");
        assert_eq!(merged.data.other_names.len(), 1);
        assert_eq!(merged.data.other_names[0].kind, OtherNameKind::Alias);
        assert_eq!(merged.data.other_names[0].name.given, "Ivan");
        let kinds: Vec<EventKind> = merged.data.events.iter().map(|e| e.kind).collect();
        assert_eq!(
            kinds,
            vec![EventKind::Birth, EventKind::Death],
            "his own birth"
        );
        assert_eq!(merged.data.citations.len(), 1);
        assert_eq!(merged.labels, vec![1, 2]);
        assert_eq!(tree.main_person().unwrap(), Some(ivan));
        assert_eq!(tree.associations(ivan).unwrap().len(), 1);
        assert_eq!(
            count(
                &tree,
                &format!("SELECT count(*) FROM family WHERE partner1_id = {ivan}")
            ),
            1
        );
        // The photo is linked once, with the mark.
        assert_eq!(
            count(
                &tree,
                "SELECT count(*) FROM media_link WHERE media_id = 1 AND tag IS NOT NULL"
            ),
            1
        );
        assert_eq!(count(&tree, "SELECT count(*) FROM media_link"), 1);
        assert!(tree.get_person(latin).is_err());

        // A copy before the first merge only.
        let backups = |dir: &std::path::Path| {
            std::fs::read_dir(dir.join("test - резервни копия"))
                .map(|entries| {
                    entries
                        .flatten()
                        .filter(|entry| {
                            entry
                                .file_name()
                                .to_string_lossy()
                                .contains(crate::backup::MERGE_SUFFIX)
                        })
                        .count()
                })
                .unwrap_or(0)
        };
        assert_eq!(backups(dir.path()), 1);

        tree.undo().unwrap();
        assert_eq!(tree.get_person(latin).unwrap().data.name.given, "Ivan");
        assert_eq!(tree.get_person(ivan).unwrap().data.other_names.len(), 0);
        assert_eq!(tree.main_person().unwrap(), Some(latin));

        // The other name and the other birth this time.
        tree.merge_people(
            ivan,
            latin,
            PersonMerge {
                name: MergeSide::Other,
                birth: MergeBoth::Other,
                ..all_keep()
            },
        )
        .unwrap();
        let merged = tree.get_person(ivan).unwrap();
        assert_eq!(merged.data.name.given, "Ivan");
        assert_eq!(merged.data.other_names[0].name.given, "Иван");
        let birth = merged
            .data
            .events
            .iter()
            .find(|e| e.kind == EventKind::Birth);
        assert_eq!(birth.unwrap().date, Some(date(DateKind::Plain, year(1891))));
        assert_eq!(merged.data.events.len(), 2, "his birth and the only death");
        assert_eq!(backups(dir.path()), 1);
    }

    #[test]
    fn couples_with_the_same_partners_become_one() {
        let (_dir, mut tree) = new_tree();
        let a = tree.create_person(person("Иван", "Петров")).unwrap();
        let b = tree.create_person(person("Иван", "Петров")).unwrap();
        let wife = tree.create_person(person("Мария", "Петрова")).unwrap();
        let first = tree.create_person(person("Анна", "Петрова")).unwrap();
        let second = tree.create_person(person("Борис", "Петров")).unwrap();
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, kind, partner1_id, partner2_id, note)
                     VALUES (1, 'unknown', {a}, {wife}, ''), (2, 'marriage', {wife}, {b}, '<p>Сватба</p>');
                 INSERT INTO family_child (family_id, person_id)
                     VALUES (1, {first}), (2, {first}), (2, {second});"
            ))
            .unwrap();
        tree.merge_people(a, b, all_keep()).unwrap();
        assert_eq!(count(&tree, "SELECT count(*) FROM family"), 1);
        assert_eq!(count(&tree, "SELECT count(*) FROM family_child"), 2);
        let family = tree.get_family(1).unwrap();
        assert_eq!(
            family.data.kind,
            crate::tree::families::FamilyKind::Marriage
        );
        assert_eq!(family.data.note, "<p>Сватба</p>");
    }

    #[test]
    fn partners_ancestors_and_the_same_one_are_not_merged() {
        let (dir, mut tree) = new_tree();
        let a = tree.create_person(person("Иван", "Петров")).unwrap();
        let b = tree.create_person(person("Иван", "Петров")).unwrap();
        let son = tree.create_person(person("Иван", "Петров")).unwrap();
        let before = tree.history_state();
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id, partner2_id) VALUES (1, {a}, {b});
                 INSERT INTO family_child (family_id, person_id) VALUES (1, {son});"
            ))
            .unwrap();
        for (keep, other, code) in [
            (a, b, ErrorCode::InvalidInput),
            (son, a, ErrorCode::InvalidInput),
            (a, a, ErrorCode::InvalidInput),
            (a, 99, ErrorCode::RecordNotFound),
        ] {
            assert_eq!(
                tree.merge_people(keep, other, all_keep()).unwrap_err().code,
                code
            );
        }
        assert_eq!(tree.history_state(), before);
        assert!(
            !dir.path().join("test - резервни копия").exists(),
            "no copy"
        );
    }

    #[test]
    fn merged_places_take_what_was_in_the_other() {
        let (_dir, mut tree) = new_tree();
        let plovdiv = tree
            .create_place(place("Пловдив", PlaceKind::Province, None))
            .unwrap();
        let banya = tree
            .create_place(place("Баня", PlaceKind::Village, Some(plovdiv)))
            .unwrap();
        let mut latin_data = place("Banya", PlaceKind::Other, None);
        latin_data.latitude = Some(42.5);
        latin_data.longitude = Some(24.8);
        latin_data.note = "<p>Минерални бани</p>".into();
        let latin = tree.create_place(latin_data).unwrap();
        let quarter = tree
            .create_place(place("Махала", PlaceKind::Hamlet, Some(latin)))
            .unwrap();
        let mut ivan = person("Иван", "Петров");
        ivan.events = vec![event_at(EventKind::Birth, PlaceRef::Id(latin))];
        let ivan = tree.create_person(ivan).unwrap();

        tree.merge_places(
            banya,
            latin,
            PlaceMerge {
                name: MergeSide::Keep,
                kind: MergeSide::Keep,
                parent: MergeSide::Keep,
                coordinates: MergeSide::Other,
                note: MergeBoth::Both,
            },
        )
        .unwrap();
        let merged = tree.get_place(banya).unwrap();
        assert_eq!(merged.data.name, "Баня");
        assert_eq!(merged.data.parent_id, Some(plovdiv));
        assert_eq!(merged.data.latitude, Some(42.5));
        assert_eq!(merged.data.note, "<p>Минерални бани</p>");
        assert_eq!(merged.data.other_names[0].name, "Banya");
        assert_eq!(tree.get_place(quarter).unwrap().data.parent_id, Some(banya));
        let event = &tree.get_person(ivan).unwrap().data.events[0];
        assert_eq!(event.place, Some(PlaceRef::Id(banya)));
        assert!(tree.get_place(latin).is_err());
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::MergePlaces, "Баня"))
        );

        // Not with a place inside it.
        let choice = PlaceMerge {
            name: MergeSide::Keep,
            kind: MergeSide::Keep,
            parent: MergeSide::Keep,
            coordinates: MergeSide::Keep,
            note: MergeBoth::Keep,
        };
        assert_eq!(
            tree.merge_places(plovdiv, quarter, choice)
                .unwrap_err()
                .code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn merged_sources_take_the_citations() {
        let (_dir, mut tree) = new_tree();
        let source = |title: &str, author: &str| SourceData {
            title: title.into(),
            author: author.into(),
            publication: String::new(),
            repository: None,
            note: String::new(),
        };
        let first = tree.create_source(source("Регистър", "")).unwrap();
        let second = tree
            .create_source(source("Регистър на ражданията", "Община Баня"))
            .unwrap();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        tree.conn
            .execute(
                "INSERT INTO citation (source_id, person_id) VALUES (?1, ?2)",
                [second, ivan],
            )
            .unwrap();
        tree.merge_sources(
            first,
            second,
            SourceMerge {
                title: MergeSide::Other,
                author: MergeSide::Other,
                publication: MergeSide::Keep,
                repository: MergeSide::Keep,
                note: MergeBoth::Both,
            },
        )
        .unwrap();
        let merged = tree.get_source(first).unwrap();
        assert_eq!(merged.data.title, "Регистър на ражданията");
        assert_eq!(merged.data.author, "Община Баня");
        assert_eq!(
            count(
                &tree,
                &format!("SELECT count(*) FROM citation WHERE source_id = {first}")
            ),
            1
        );
        assert!(tree.get_source(second).is_err());
    }

    #[test]
    fn merged_people_and_couples_keep_the_details_of_their_events() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let mut other = person("Иван", "Петров");
        other.events = vec![EventData {
            date: Some(date(DateKind::Plain, on(1890, 3, 5))),
            time: Some("14:30".into()),
            registered: Some(date(DateKind::Plain, year(1891))),
            ..EventData::new(EventKind::Birth)
        }];
        let other = tree.create_person(other).unwrap();
        let maria = tree.create_person(person("Мария", "Петрова")).unwrap();
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id, partner2_id)
                     VALUES (1, {ivan}, {maria}), (2, {other}, {maria});"
            ))
            .unwrap();
        let mut couple = tree.get_family(2).unwrap().data;
        couple.events = vec![EventData {
            both_rites: true,
            ..in_year(EventKind::CivilMarriage, 1912)
        }];
        tree.update_family(2, couple).unwrap();

        let keep_birth = PersonMerge {
            birth: MergeBoth::Other,
            ..all_keep()
        };
        tree.merge_people(ivan, other, keep_birth).unwrap();
        let birth = &tree.get_person(ivan).unwrap().data.events[0];
        assert_eq!(birth.time.as_deref(), Some("14:30"));
        assert_eq!(birth.registered, Some(date(DateKind::Plain, year(1891))));
        assert!(tree.get_family(1).unwrap().data.events[0].both_rites);

        tree.undo().unwrap();
        assert!(tree.get_family(2).unwrap().data.events[0].both_rites);
        let birth = &tree.get_person(other).unwrap().data.events[0];
        assert_eq!(birth.time.as_deref(), Some("14:30"));
    }

    #[test]
    fn a_clan_that_either_had_stays_after_a_merge() {
        let (_dir, mut tree) = new_tree();
        let petar = man(&mut tree, "Петър");
        let ivan = son(&mut tree, petar, "Иван");
        let zhelevi = tree.create_clan(clan("Желеви"), Some(petar)).unwrap();
        let grandson = son(&mut tree, ivan, "Стоян");
        // Taken off here, given by hand there.
        tree.remove_person_clan(ivan, zhelevi).unwrap();
        let given = man(&mut tree, "Иван");
        tree.add_person_clan(given, zhelevi).unwrap();
        tree.merge_people(ivan, given, all_keep()).unwrap();
        assert_eq!(clans_of(&tree, ivan), ["Желеви"]);
        assert_eq!(clans_of(&tree, grandson), ["Желеви от Иван"]);
        tree.undo().unwrap();
        assert!(clans_of(&tree, ivan).is_empty());
        assert_eq!(clans_of(&tree, given), ["Желеви"]);
        tree.remove_person_clan(given, zhelevi).unwrap();

        // Taken off here, inherited there: no mark is needed.
        let brother = son(&mut tree, petar, "Иван");
        tree.merge_people(ivan, brother, all_keep()).unwrap();
        assert_eq!(clans_of(&tree, ivan), ["Желеви от Петър"]);
        assert_eq!(count(&tree, "SELECT count(*) FROM person_clan"), 1);
        tree.undo().unwrap();

        // Nobody had it: the removal stays.
        tree.merge_people(given, ivan, all_keep()).unwrap();
        assert!(clans_of(&tree, given).is_empty());
        assert!(clans_of(&tree, grandson).is_empty());
        assert_eq!(count(&tree, "SELECT count(*) FROM person_clan"), 2);
    }

    #[test]
    fn a_child_of_two_joined_couples_keeps_its_clans() {
        let (_dir, mut tree) = new_tree();
        let a = man(&mut tree, "Иван");
        let b = man(&mut tree, "Иван");
        let angel = man(&mut tree, "Ангел");
        tree.create_clan(clan("Желеви"), Some(b)).unwrap();
        // In the couple that stays the child does not inherit.
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id) VALUES (1, {a}), (2, {b});
                 INSERT INTO family_child (family_id, person_id, relation1)
                     VALUES (1, {angel}, 'adopted'), (2, {angel}, 'biological');"
            ))
            .unwrap();
        assert_eq!(clans_of(&tree, angel), ["Желеви от Иван"]);
        tree.merge_people(a, b, all_keep()).unwrap();
        assert_eq!(clans_of(&tree, angel), ["Желеви"]);

        // A woman passes nothing on, as after any change of sex.
        tree.undo().unwrap();
        tree.conn
            .execute("UPDATE person SET sex = 'female' WHERE id = ?1", [a])
            .unwrap();
        tree.merge_people(a, b, all_keep()).unwrap();
        assert!(clans_of(&tree, angel).is_empty());
    }

    #[test]
    fn joined_couples_with_swapped_partners_keep_the_relations() {
        let (_dir, mut tree) = new_tree();
        let a = man(&mut tree, "Иван");
        let b = man(&mut tree, "Иван");
        let wife = tree.create_person(person("Мария", "Петрова")).unwrap();
        let boy = man(&mut tree, "Борис");
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id, partner2_id)
                     VALUES (1, {a}, {wife}), (2, {wife}, {b});
                 INSERT INTO family_child
                     (family_id, person_id, relation1, relation2, inherit1, inherit2)
                     VALUES (2, {boy}, 'step', 'adopted', 'off', 'on');"
            ))
            .unwrap();
        tree.create_clan(clan("Желеви"), Some(b)).unwrap();
        assert_eq!(clans_of(&tree, boy), ["Желеви от Иван"]);
        tree.merge_people(a, b, all_keep()).unwrap();
        assert_eq!(
            count(
                &tree,
                "SELECT count(*) FROM family_child WHERE family_id = 1
                     AND relation1 = 'adopted' AND relation2 = 'step'
                     AND inherit1 = 'on' AND inherit2 = 'off'"
            ),
            1
        );
        assert_eq!(clans_of(&tree, boy), ["Желеви от Иван"]);
    }
}
