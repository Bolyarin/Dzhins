//! Copies people from one tree into another (spec 4.4), with everything that belongs to
//! them and with new ids, or a whole tree into the open one (spec 8.3).
//!
//! The rows are copied as they are, so nothing is lost on the way. [`Plan`] decides which
//! rows go along, [`copy_media_files`] copies the contents of the files (outside the
//! history, like `TreeFile::store_file`) and [`copy_records`] the rest, through an
//! [`Edit`]. A new table or column must be added to [`TABLES`]; a test checks that.

use super::TreeFile;
use super::clans::{Holders, Lines, MAX_CLAN_NOTE_CHARS, held, holders, set_mark};
use super::duplicates::{DuplicateKind, forget_marks_above};
use super::exchange::clip;
use super::history::{Action, ChangeLabel, Edit};
use super::merge::{MergeBoth, notes};
use super::people::{person_missing, tree_note};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, params_from_iter};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// How the rows of a table are copied.
struct Table {
    name: &'static str,
    /// Columns copied as they are.
    plain: &'static [&'static str],
    /// (column, table) for ids of records that are always copied too.
    ids: &'static [(&'static str, &'static str)],
    /// The same for records that may stay behind; then the column becomes NULL.
    maybe: &'static [(&'static str, &'static str)],
}

/// In the order of writing: what a row refers to comes before it. The files of the media,
/// the findings, the pairs that are not duplicates and the settings have their own code.
const TABLES: &[Table] = &[
    Table {
        name: "label",
        plain: &["name", "color"],
        ids: &[],
        maybe: &[],
    },
    Table {
        name: "clan",
        plain: &["name", "color", "note"],
        ids: &[],
        maybe: &[],
    },
    Table {
        name: "repository",
        plain: &["name", "address", "note"],
        ids: &[],
        maybe: &[],
    },
    Table {
        name: "source",
        plain: &["title", "author", "publication", "note"],
        ids: &[("repository_id", "repository")],
        maybe: &[],
    },
    Table {
        name: "place",
        plain: &["kind", "name", "latitude", "longitude", "note"],
        ids: &[],
        maybe: &[("parent_id", "place")],
    },
    Table {
        name: "place_name",
        plain: &["name", "date", "date_sort", "note"],
        ids: &[("place_id", "place")],
        maybe: &[],
    },
    Table {
        name: "media",
        plain: &[
            "kind",
            "file_name",
            "title",
            "date",
            "date_sort",
            "description",
            "note",
            "added_at",
        ],
        ids: &[("file_id", "media_file"), ("place_id", "place")],
        maybe: &[],
    },
    Table {
        name: "person",
        plain: &[
            "sex",
            "living",
            "created_at",
            "updated_at",
            "note",
            "photo_crop",
        ],
        ids: &[("photo_id", "media")],
        maybe: &[],
    },
    Table {
        name: "person_name",
        plain: &[
            "kind",
            "prefix",
            "given",
            "patronymic",
            "surname",
            "birth_surname",
            "nickname",
            "suffix",
            "date",
            "date_sort",
        ],
        ids: &[("person_id", "person")],
        maybe: &[],
    },
    Table {
        name: "family",
        plain: &["kind", "note"],
        ids: &[],
        maybe: &[("partner1_id", "person"), ("partner2_id", "person")],
    },
    Table {
        name: "family_child",
        plain: &["relation1", "relation2", "inherit1", "inherit2"],
        ids: &[("family_id", "family"), ("person_id", "person")],
        maybe: &[],
    },
    Table {
        name: "event",
        plain: &[
            "kind",
            "custom_kind",
            "date",
            "date_sort",
            "description",
            "note",
            "time",
            "registered",
            "both_rites",
        ],
        ids: &[
            ("person_id", "person"),
            ("family_id", "family"),
            ("place_id", "place"),
        ],
        maybe: &[],
    },
    Table {
        name: "citation",
        plain: &["page", "date", "date_sort", "reliability", "note"],
        ids: &[
            ("source_id", "source"),
            ("person_id", "person"),
            ("name_id", "person_name"),
            ("event_id", "event"),
            ("family_id", "family"),
        ],
        maybe: &[],
    },
    Table {
        name: "media_link",
        plain: &["tag"],
        ids: &[
            ("media_id", "media"),
            ("person_id", "person"),
            ("family_id", "family"),
            ("event_id", "event"),
            ("source_id", "source"),
            ("place_id", "place"),
        ],
        maybe: &[],
    },
    Table {
        name: "association",
        plain: &["role", "custom_role"],
        ids: &[("person_id", "person"), ("associate_id", "person")],
        maybe: &[("event_id", "event")],
    },
    Table {
        name: "person_label",
        plain: &[],
        ids: &[("person_id", "person"), ("label_id", "label")],
        maybe: &[],
    },
    Table {
        name: "person_clan",
        plain: &["granted"],
        ids: &[("person_id", "person"), ("clan_id", "clan")],
        maybe: &[],
    },
    Table {
        name: "task",
        plain: &["title", "description", "created_at", "done_at"],
        ids: &[],
        maybe: &[],
    },
    Table {
        name: "task_person",
        plain: &[],
        ids: &[("task_id", "task"), ("person_id", "person")],
        maybe: &[],
    },
    Table {
        name: "task_source",
        plain: &[],
        ids: &[("task_id", "task"), ("source_id", "source")],
        maybe: &[],
    },
];

const FILE_COLUMNS: &[&str] = &["sha256", "size", "mime", "thumbnail", "width", "height"];

/// The new id of each copied record, by table and old id.
#[derive(Default)]
pub(super) struct NewIds(HashMap<&'static str, HashMap<i64, i64>>);

impl NewIds {
    pub fn get(&self, table: &str, old: i64) -> Option<i64> {
        self.0.get(table)?.get(&old).copied()
    }

    fn add(&mut self, table: &'static str, old: i64, new: i64) {
        self.0.entry(table).or_default().insert(old, new);
    }
}

/// The chosen people without repeats. There must be some and all must exist.
pub(super) fn chosen_people(conn: &Connection, people: &[i64]) -> AppResult<BTreeSet<i64>> {
    let chosen: BTreeSet<i64> = people.iter().copied().collect();
    if chosen.is_empty() {
        return Err(AppError::new(ErrorCode::InvalidInput, "nobody is selected"));
    }
    let known: HashSet<i64> = rows(conn, "SELECT id FROM person")?
        .into_iter()
        .filter_map(|[id]| id)
        .collect();
    match chosen.iter().find(|id| !known.contains(id)) {
        Some(&id) => Err(person_missing(id)),
        None => Ok(chosen),
    }
}

/// Reads rows of ids.
fn rows<const N: usize>(conn: &Connection, sql: &str) -> AppResult<Vec<[Option<i64>; N]>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        let mut ids = [None; N];
        for (index, id) in ids.iter_mut().enumerate() {
            *id = row.get(index)?;
        }
        Ok(ids)
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn has(set: &BTreeSet<i64>, id: Option<i64>) -> bool {
    id.is_some_and(|id| set.contains(&id))
}

/// Which rows go along with the chosen people.
pub(super) struct Plan {
    /// The ids by table, in the order of writing.
    rows: HashMap<&'static str, Vec<i64>>,
    /// The clans of the chosen people in the old tree.
    held: Holders,
    /// Whether labels and clans become one with those of the same name in the target.
    join_names: bool,
}

impl Plan {
    pub fn new(conn: &Connection, people: &[i64]) -> AppResult<Self> {
        let people = chosen_people(conn, people)?;
        let names: BTreeSet<i64> = rows(conn, "SELECT id, person_id FROM person_name")?
            .into_iter()
            .filter_map(|[id, person]| id.filter(|_| has(&people, person)))
            .collect();

        // A couple stays with two of its people, as in a branch (spec 8.2).
        let mut members: HashMap<i64, usize> = HashMap::new();
        for [id, partner1, partner2] in
            rows(conn, "SELECT id, partner1_id, partner2_id FROM family")?
        {
            for partner in [partner1, partner2] {
                if let Some(id) = id.filter(|_| has(&people, partner)) {
                    *members.entry(id).or_default() += 1;
                }
            }
        }
        let children: Vec<[Option<i64>; 3]> =
            rows(conn, "SELECT id, family_id, person_id FROM family_child")?;
        for &[_, family, child] in &children {
            if let Some(family) = family.filter(|_| has(&people, child)) {
                *members.entry(family).or_default() += 1;
            }
        }
        let families: BTreeSet<i64> = members
            .into_iter()
            .filter_map(|(id, count)| (count >= 2).then_some(id))
            .collect();
        let children: BTreeSet<i64> = children
            .into_iter()
            .filter(|&[_, family, child]| has(&families, family) && has(&people, child))
            .filter_map(|[id, ..]| id)
            .collect();

        let mut events = BTreeSet::new();
        let mut event_places = Vec::new();
        for [id, person, family, place] in
            rows(conn, "SELECT id, person_id, family_id, place_id FROM event")?
        {
            if has(&people, person) || has(&families, family) {
                events.extend(id);
                event_places.extend(place);
            }
        }
        let associations: BTreeSet<i64> =
            rows(conn, "SELECT id, person_id, associate_id FROM association")?
                .into_iter()
                .filter(|&[_, person, associate]| has(&people, person) && has(&people, associate))
                .filter_map(|[id, ..]| id)
                .collect();

        let mut tasks = BTreeSet::new();
        let mut task_people = BTreeSet::new();
        for [id, task, person] in rows(conn, "SELECT id, task_id, person_id FROM task_person")? {
            if has(&people, person) {
                task_people.extend(id);
                tasks.extend(task);
            }
        }
        let mut sources = BTreeSet::new();
        let mut task_sources = BTreeSet::new();
        for [id, task, source] in rows(conn, "SELECT id, task_id, source_id FROM task_source")? {
            if has(&tasks, task) {
                task_sources.extend(id);
                sources.extend(source);
            }
        }
        let mut citations = BTreeSet::new();
        for [id, source, person, name, event, family] in rows(
            conn,
            "SELECT id, source_id, person_id, name_id, event_id, family_id FROM citation",
        )? {
            if has(&people, person)
                || has(&names, name)
                || has(&events, event)
                || has(&families, family)
            {
                citations.extend(id);
                sources.extend(source);
            }
        }
        let repositories: BTreeSet<i64> = rows(conn, "SELECT id, repository_id FROM source")?
            .into_iter()
            .filter(|&[id, _]| has(&sources, id))
            .filter_map(|[_, repository]| repository)
            .collect();

        // Media bring their places along, and places their media and the places they lie in.
        let links: Vec<[Option<i64>; 7]> = rows(
            conn,
            "SELECT id, media_id, person_id, family_id, event_id, source_id, place_id
             FROM media_link",
        )?;
        let owned = |&[_, _, person, family, event, source, _]: &[Option<i64>; 7]| {
            has(&people, person)
                || has(&families, family)
                || has(&events, event)
                || has(&sources, source)
        };
        let mut new_media: Vec<i64> = links
            .iter()
            .filter(|link| owned(link))
            .filter_map(|link| link[1])
            .collect();
        for [person, photo] in rows(conn, "SELECT id, photo_id FROM person")? {
            new_media.extend(photo.filter(|_| has(&people, person)));
        }
        let mut media_of_place: HashMap<i64, Vec<i64>> = HashMap::new();
        for link in &links {
            if let (Some(media), Some(place)) = (link[1], link[6]) {
                media_of_place.entry(place).or_default().push(media);
            }
        }
        let map = |rows: Vec<[Option<i64>; 2]>| -> HashMap<i64, i64> {
            rows.into_iter()
                .filter_map(|[id, other]| id.zip(other))
                .collect()
        };
        let place_of_media = map(rows(conn, "SELECT id, place_id FROM media")?);
        let parent_of_place = map(rows(conn, "SELECT id, parent_id FROM place")?);
        let mut media = BTreeSet::new();
        let mut places = BTreeSet::new();
        let mut new_places = event_places;
        loop {
            if let Some(id) = new_media.pop() {
                if media.insert(id) {
                    new_places.extend(place_of_media.get(&id));
                }
            } else if let Some(id) = new_places.pop() {
                if places.insert(id) {
                    new_places.extend(parent_of_place.get(&id));
                    new_media.extend(media_of_place.get(&id).into_iter().flatten());
                }
            } else {
                break;
            }
        }
        let links: BTreeSet<i64> = links
            .iter()
            .filter(|link| owned(link) || has(&places, link[6]))
            .filter_map(|link| link[0])
            .collect();
        let place_names: BTreeSet<i64> = rows(conn, "SELECT id, place_id FROM place_name")?
            .into_iter()
            .filter_map(|[id, place]| id.filter(|_| has(&places, place)))
            .collect();

        let mut labels = BTreeSet::new();
        let mut person_labels = BTreeSet::new();
        for [id, person, label] in rows(conn, "SELECT id, person_id, label_id FROM person_label")? {
            if has(&people, person) {
                person_labels.extend(id);
                labels.extend(label);
            }
        }
        let mut held = holders(conn)?;
        held.retain(|person, _| people.contains(person));
        let clans: BTreeSet<i64> = held.values().flatten().map(|held| held.clan_id).collect();
        // A clan somebody was taken off, and that nobody copied has, stays behind.
        let marks: BTreeSet<i64> = rows(conn, "SELECT id, person_id, clan_id FROM person_clan")?
            .into_iter()
            .filter(|&[_, person, clan]| has(&people, person) && has(&clans, clan))
            .filter_map(|[id, ..]| id)
            .collect();

        let places = parents_first(&places, &parent_of_place);
        let rows = [
            ("label", labels),
            ("clan", clans),
            ("repository", repositories),
            ("source", sources),
            ("place_name", place_names),
            ("media", media),
            ("person", people),
            ("person_name", names),
            ("family", families),
            ("family_child", children),
            ("event", events),
            ("citation", citations),
            ("media_link", links),
            ("association", associations),
            ("person_label", person_labels),
            ("person_clan", marks),
            ("task", tasks),
            ("task_person", task_people),
            ("task_source", task_sources),
        ]
        .into_iter()
        .map(|(table, ids)| (table, ids.into_iter().collect()))
        .chain([("place", places)])
        .collect();
        Ok(Self {
            rows,
            held,
            join_names: false,
        })
    }

    /// Everything in the tree, also what nobody uses, to go into a tree that has records.
    pub fn everything(conn: &Connection) -> AppResult<Self> {
        let mut all = HashMap::new();
        for table in TABLES {
            let ids = rows(conn, &format!("SELECT id FROM {} ORDER BY id", table.name))?;
            all.insert(table.name, ids.into_iter().filter_map(|[id]| id).collect());
        }
        let parents: Vec<[Option<i64>; 2]> = rows(conn, "SELECT id, parent_id FROM place")?;
        let places: BTreeSet<i64> = parents.iter().filter_map(|&[id, _]| id).collect();
        let parents = parents
            .into_iter()
            .filter_map(|[id, parent]| id.zip(parent))
            .collect();
        all.insert("place", parents_first(&places, &parents));
        Ok(Self {
            rows: all,
            held: holders(conn)?,
            join_names: true,
        })
    }

    fn rows(&self, table: &str) -> &[i64] {
        self.rows.get(table).map_or(&[], Vec::as_slice)
    }
}

/// The places with every place after the one it lies in.
fn parents_first(places: &BTreeSet<i64>, parents: &HashMap<i64, i64>) -> Vec<i64> {
    let mut order = Vec::with_capacity(places.len());
    let mut seen = HashSet::new();
    for &place in places {
        let mut line = Vec::new();
        let mut next = Some(place);
        // Stops at a place already in the list, which also ends a loop in a broken file.
        while let Some(id) = next.filter(|&id| seen.insert(id)) {
            line.push(id);
            next = parents.get(&id).copied();
        }
        order.extend(line.into_iter().rev());
    }
    order
}

/// Copies the contents of the media files, a part at a time, outside the history. A file
/// the target already has is used as it is. Gives the new ids for [`copy_records`].
pub(super) fn copy_media_files(
    source: &Connection,
    target: &mut Connection,
    plan: &Plan,
) -> AppResult<NewIds> {
    let mut file_of = source.prepare("SELECT file_id FROM media WHERE id = ?1")?;
    let mut files: BTreeSet<i64> = BTreeSet::new();
    for media in plan.rows("media") {
        files.insert(file_of.query_row([media], |row| row.get(0))?);
    }
    let columns = FILE_COLUMNS.join(", ");
    let mut read = source.prepare(&format!("SELECT {columns} FROM media_file WHERE id = ?1"))?;
    let mut read_parts =
        source.prepare("SELECT seq, data FROM media_chunk WHERE file_id = ?1 ORDER BY seq")?;

    let mut ids = NewIds::default();
    let tx = target.transaction()?;
    {
        let mut find = tx.prepare("SELECT id FROM media_file WHERE sha256 = ?1")?;
        let mut insert = tx.prepare(&format!(
            "INSERT INTO media_file ({columns}) VALUES ({})",
            vec!["?"; FILE_COLUMNS.len()].join(", ")
        ))?;
        let mut insert_part =
            tx.prepare("INSERT INTO media_chunk (file_id, seq, data) VALUES (?1, ?2, ?3)")?;
        for old in files {
            let values: Vec<Value> = read.query_row([old], |row| {
                (0..FILE_COLUMNS.len())
                    .map(|index| row.get(index))
                    .collect()
            })?;
            let known: Option<i64> = find
                .query_map([&values[0]], |row| row.get(0))?
                .next()
                .transpose()?;
            if let Some(known) = known {
                ids.add("media_file", old, known);
                continue;
            }
            insert.execute(params_from_iter(values))?;
            let new = tx.last_insert_rowid();
            ids.add("media_file", old, new);
            let mut parts = read_parts.query([old])?;
            while let Some(part) = parts.next()? {
                let seq: i64 = part.get(0)?;
                let data = part.get_ref(1)?.as_blob().map_err(rusqlite::Error::from)?;
                insert_part.execute(rusqlite::params![new, seq, data])?;
            }
        }
    }
    tx.commit()?;
    Ok(ids)
}

/// Copies the rows of the plan. `ids` are the files from [`copy_media_files`]; the new
/// ids of everything come back.
pub(super) fn copy_records(
    source: &Connection,
    edit: &mut Edit<'_>,
    plan: &Plan,
    mut ids: NewIds,
) -> AppResult<NewIds> {
    for table in TABLES {
        let rows = plan.rows(table.name);
        match table.name {
            "label" | "clan" if plan.join_names => {
                copy_or_join(source, edit, table, rows, &mut ids)?;
            }
            "person_label" | "person_clan" if plan.join_names => {
                let rows = without_repeats(source, table, rows, &ids)?;
                copy_table(source, edit, table, &rows, &mut ids)?;
            }
            _ => copy_table(source, edit, table, rows, &mut ids)?,
        }
    }
    forget_choices_for_nobody(edit, &ids)?;
    keep_held_clans(edit, &plan.held, &ids)?;
    copy_dismissed(source, edit, &ids)?;
    copy_not_duplicates(source, edit, &ids)?;
    Ok(ids)
}

fn copy_table(
    source: &Connection,
    edit: &mut Edit<'_>,
    table: &Table,
    rows: &[i64],
    ids: &mut NewIds,
) -> AppResult<()> {
    let references: Vec<_> = table.ids.iter().chain(table.maybe).collect();
    let columns: Vec<&str> = references
        .iter()
        .map(|(column, _)| *column)
        .chain(table.plain.iter().copied())
        .collect();
    let mut read = source.prepare(&format!(
        "SELECT {} FROM {} WHERE id = ?1",
        columns.join(", "),
        table.name
    ))?;
    for &old in rows {
        let mut values: Vec<(&str, Value)> = read.query_row([old], |row| {
            columns
                .iter()
                .enumerate()
                .map(|(index, &column)| Ok((column, row.get(index)?)))
                .collect()
        })?;
        for (index, (column, to)) in references.iter().enumerate() {
            let Value::Integer(id) = values[index].1 else {
                continue;
            };
            let new = ids.get(to, id);
            if new.is_none() && index < table.ids.len() {
                return Err(AppError::new(
                    ErrorCode::Database,
                    format!("{column} of {} {old} was not copied", table.name),
                ));
            }
            values[index].1 = new.into();
        }
        let new = edit.insert(table.name, &values)?;
        ids.add(table.name, old, new);
    }
    Ok(())
}

/// Copies labels or clans. One whose name is already there (ignoring case, as the app
/// compares them) becomes that one, which keeps its colour; the notes of both clans stay,
/// up to the longest note the form of a clan takes.
fn copy_or_join(
    source: &Connection,
    edit: &mut Edit<'_>,
    table: &Table,
    rows: &[i64],
    ids: &mut NewIds,
) -> AppResult<()> {
    let has_note = table.plain.contains(&"note");
    let note = |conn: &Connection, id: i64| -> AppResult<String> {
        let sql = format!("SELECT note FROM {} WHERE id = ?1", table.name);
        Ok(conn.query_row(&sql, [id], |row| row.get(0))?)
    };
    let mut by_name: HashMap<String, i64> = edit
        .conn()
        .prepare(&format!("SELECT name, id FROM {}", table.name))?
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get(1)?)))?
        .map(|row| row.map(|(name, id)| (name.to_lowercase(), id)))
        .collect::<Result<_, _>>()?;
    let mut read = source.prepare(&format!("SELECT name FROM {} WHERE id = ?1", table.name))?;
    for &old in rows {
        let name: String = read.query_row([old], |row| row.get(0))?;
        let name = name.to_lowercase();
        if let Some(&same) = by_name.get(&name) {
            ids.add(table.name, old, same);
            if has_note {
                let both = notes(
                    MergeBoth::Both,
                    note(edit.conn(), same)?,
                    note(source, old)?,
                );
                let both = clip(&both, MAX_CLAN_NOTE_CHARS);
                edit.update(table.name, same, &[("note", both.into())])?;
            }
            continue;
        }
        copy_table(source, edit, table, &[old], ids)?;
        by_name.extend(ids.get(table.name, old).map(|new| (name, new)));
    }
    Ok(())
}

/// The rows of `person_label` or `person_clan` without those that would repeat a pair,
/// because two names of the source became one.
fn without_repeats(
    source: &Connection,
    table: &Table,
    rows: &[i64],
    ids: &NewIds,
) -> AppResult<Vec<i64>> {
    let columns: Vec<&str> = table.ids.iter().map(|(column, _)| *column).collect();
    let mut read = source.prepare(&format!(
        "SELECT {} FROM {} WHERE id = ?1",
        columns.join(", "),
        table.name
    ))?;
    let mut seen = HashSet::new();
    let mut kept = Vec::with_capacity(rows.len());
    for &row in rows {
        let pair = read.query_row([row], |found| {
            table
                .ids
                .iter()
                .enumerate()
                .map(|(index, (_, to))| Ok(ids.get(to, found.get(index)?)))
                .collect::<Result<Vec<_>, _>>()
        })?;
        if seen.insert(pair) {
            kept.push(row);
        }
    }
    Ok(kept)
}

/// "Inherits the clan" is said of one father; without him it goes back to automatic, so
/// that it does not hold for another father added later (as in the form of the couple).
fn forget_choices_for_nobody(edit: &mut Edit<'_>, ids: &NewIds) -> AppResult<()> {
    let copied: HashSet<i64> = ids
        .0
        .get("family_child")
        .into_iter()
        .flat_map(HashMap::values)
        .copied()
        .collect();
    for (partner, inherit) in [("partner1_id", "inherit1"), ("partner2_id", "inherit2")] {
        let links: Vec<[Option<i64>; 1]> = rows(
            edit.conn(),
            &format!(
                "SELECT family_child.id FROM family_child
                 JOIN family ON family.id = family_child.family_id
                 WHERE {partner} IS NULL AND {inherit} <> 'auto'"
            ),
        )?;
        for link in links.into_iter().filter_map(|[id]| id) {
            if copied.contains(&link) {
                let auto = Value::Text("auto".into());
                edit.update("family_child", link, &[(inherit, auto)])?;
            }
        }
    }
    Ok(())
}

/// Gives by hand the clans that came from somebody who was not copied (spec 4.4): to the
/// first in each line, so that those below still inherit.
fn keep_held_clans(edit: &mut Edit<'_>, before: &Holders, ids: &NewIds) -> AppResult<()> {
    if before.is_empty() {
        return Ok(());
    }
    let mut wanted = Vec::new();
    for (&person, clans) in before {
        for clan in clans {
            wanted.extend(ids.get("person", person).zip(ids.get("clan", clan.clan_id)));
        }
    }
    let mut lines = Lines::load(edit.conn())?;
    loop {
        let now = lines.holders();
        let mut lost: BTreeMap<i64, BTreeSet<i64>> = BTreeMap::new();
        for &(person, clan) in &wanted {
            if held(&now, person, clan).is_none() {
                lost.entry(clan).or_default().insert(person);
            }
        }
        if lost.is_empty() {
            return Ok(());
        }
        for (clan, people) in lost {
            let below: HashSet<i64> = lines
                .links
                .iter()
                .filter(|link| link.inherits && people.contains(&link.parent))
                .map(|link| link.child)
                .collect();
            let mut tops: Vec<i64> = people
                .iter()
                .copied()
                .filter(|person| !below.contains(person))
                .collect();
            if tops.is_empty() {
                // Only a loop of fathers is left (a broken file).
                tops.extend(people.first());
            }
            for person in tops {
                set_mark(edit, person, clan, Some(true))?;
                lines.marks.insert((person, clan), true);
            }
        }
    }
}

/// The findings marked "not an error" (spec 7.1) whose people and event are all copied.
/// Their key is `kind:person:other:event`, where the last two may be empty.
fn copy_dismissed(source: &Connection, edit: &mut Edit<'_>, ids: &NewIds) -> AppResult<()> {
    let keys: Vec<String> = source
        .prepare("SELECT key FROM dismissed_issue ORDER BY id")?
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for key in keys {
        if let Some(key) = new_key(&key, ids) {
            edit.insert("dismissed_issue", &[("key", key.into())])?;
        }
    }
    Ok(())
}

fn new_key(key: &str, ids: &NewIds) -> Option<String> {
    let parts: Vec<&str> = key.split(':').collect();
    let &[kind, person, other, event] = parts.as_slice() else {
        return None;
    };
    let moved = |table: &str, id: &str| match id {
        "" => Some(String::new()),
        id => Some(ids.get(table, id.parse().ok()?)?.to_string()),
    };
    Some(format!(
        "{kind}:{}:{}:{}",
        moved("person", person)?,
        moved("person", other)?,
        moved("event", event)?
    ))
}

/// The pairs marked "not duplicates" (spec 7.2) where both are copied.
fn copy_not_duplicates(source: &Connection, edit: &mut Edit<'_>, ids: &NewIds) -> AppResult<()> {
    let pairs: Vec<(String, i64, i64)> = source
        .prepare("SELECT kind, first_id, second_id FROM not_duplicate ORDER BY id")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (kind, first, second) in pairs {
        // The kinds are named like the tables.
        if let (Some(a), Some(b)) = (ids.get(&kind, first), ids.get(&kind, second)) {
            edit.insert(
                "not_duplicate",
                &[
                    ("kind", kind.into()),
                    ("first_id", a.min(b).into()),
                    ("second_id", a.max(b).into()),
                ],
            )?;
        }
    }
    Ok(())
}

/// The highest ids of a tree (0 for none): records added later have higher ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastIds {
    pub person: i64,
    pub place: i64,
    pub source: i64,
}

impl LastIds {
    fn load(conn: &Connection) -> AppResult<Self> {
        let last = |table: &str| {
            let sql = format!("SELECT coalesce(max(id), 0) FROM {table}");
            conn.query_row(&sql, [], |row| row.get(0))
        };
        Ok(Self {
            person: last("person")?,
            place: last("place")?,
            source: last("source")?,
        })
    }
}

/// What came with an added tree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddedTree {
    pub people: usize,
    /// The last records from before the add; the pairs between old and added records
    /// have one on each side of these.
    pub last: LastIds,
}

impl TreeFile {
    /// Adds everything from another tree as one step of the history, after a copy of
    /// this one (spec 8.3). `name` is the name of the added file. The main person stays.
    pub fn add_tree(&mut self, source: &TreeFile, name: &str) -> AppResult<AddedTree> {
        let plan = Plan::everything(&source.conn)?;
        let note = tree_note(&source.conn)?;
        let added = AddedTree {
            people: plan.rows("person").len(),
            last: LastIds::load(&self.conn)?,
        };
        crate::backup::before_add(&self.path, chrono::Local::now(), |target| {
            self.copy_to(target)
        })?;
        let files = copy_media_files(&source.conn, &mut self.conn, &plan)?;
        self.edit(ChangeLabel::new(Action::AddTree, name), |edit| {
            for (kind, last) in [
                (DuplicateKind::Person, added.last.person),
                (DuplicateKind::Place, added.last.place),
                (DuplicateKind::Source, added.last.source),
            ] {
                // The kinds are named like the tables.
                if !plan.rows(kind.as_str()).is_empty() {
                    forget_marks_above(edit, kind, last)?;
                }
            }
            copy_records(&source.conn, edit, &plan, files)?;
            let both = notes(MergeBoth::Both, tree_note(edit.conn())?, note);
            edit.update("tree_setting", 1, &[("note", both.into())])
        })?;
        Ok(added)
    }

    /// Copies the people into `target`, a new tree. The main person stays the same one,
    /// if copied.
    pub fn copy_people_to(&self, people: &[i64], target: &mut TreeFile) -> AppResult<()> {
        let plan = Plan::new(&self.conn, people)?;
        let files = copy_media_files(&self.conn, &mut target.conn, &plan)?;
        let mut edit = Edit::untracked(&mut target.conn)?;
        let ids = copy_records(&self.conn, &mut edit, &plan, files)?;
        let main = self.main_person()?.and_then(|id| ids.get("person", id));
        edit.update("tree_setting", 1, &[("main_person_id", main.into())])?;
        edit.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::clans::tests::{child, clan, clans_of, couples, man, son};
    use crate::tree::people::Sex;
    use crate::tree::people::tests::new_tree;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU64, Ordering};
    use tempfile::TempDir;

    /// Иван (102) with his father Петър (101), wife Мария (103), son Стоян (104), grandson
    /// Петко (105) and best man Кольо (106), and something in every table. The ids are high,
    /// so that the old and the new ones differ.
    const TREE: &str = "
        INSERT INTO label (id, name, color) VALUES (201, 'Проверен', 'red'), (202, 'Друг', 'blue');
        INSERT INTO clan (id, name, color, note)
            VALUES (211, 'Желеви', 'green', 'Бележка за рода'), (212, 'Чужди', 'red', '');
        INSERT INTO repository (id, name, address, note)
            VALUES (221, 'Архив', 'София', 'Бележка'), (222, 'Библиотека', '', '');
        INSERT INTO source (id, title, author, publication, repository_id, note)
            VALUES (231, 'Регистър', 'Поп Иван', '1900', 221, 'Бележка'),
                   (232, 'За задачата', '', '', NULL, ''), (233, 'Чужд', '', '', 222, '');
        INSERT INTO place (id, parent_id, kind, name, latitude, longitude, note)
            VALUES (249, NULL, 'country', 'България', 42.5, 25.25, 'Бележка'),
                   (241, 249, 'village', 'Бояна', NULL, NULL, ''),
                   (242, 249, 'town', 'Пловдив', NULL, NULL, ''),
                   (243, NULL, 'town', 'Виена', NULL, NULL, '');
        INSERT INTO place_name (id, place_id, name, date, date_sort, note)
            VALUES (251, 241, 'Бояново', NULL, 5, 'Старо'), (252, 243, 'Wien', NULL, NULL, '');
        INSERT INTO media_file (id, sha256, size, mime, thumbnail, width, height)
            VALUES (261, x'01', 5, 'image/png', x'AA', 30, 20),
                   (262, x'02', 2, 'text/plain', NULL, NULL, NULL),
                   (263, x'03', 1, 'text/plain', NULL, NULL, NULL);
        INSERT INTO media_chunk (id, file_id, seq, data)
            VALUES (264, 261, 0, x'010203'), (265, 261, 1, x'0405'), (266, 262, 0, x'0607'),
                   (267, 263, 0, x'08');
        INSERT INTO media_avatar (file_id, crop, data) VALUES (261, '0,0,9,9', x'00');
        INSERT INTO media (id, file_id, kind, file_name, title, date, date_sort, place_id,
                           description, note, added_at)
            VALUES (271, 261, 'photo', 'a.png', 'Снимка', NULL, 7, 242, 'Описание', 'Бележка', 11),
                   (272, 262, 'document', 'b.txt', '', NULL, NULL, 241, '', '', 12),
                   (273, 263, 'document', 'c.txt', '', NULL, NULL, NULL, '', '', 13),
                   (274, 261, 'photo', 'same.png', '', NULL, NULL, NULL, '', '', 14);
        INSERT INTO person (id, sex, living, created_at, updated_at, note, photo_id, photo_crop)
            VALUES (101, 'male', 'auto', 1, 2, '', NULL, NULL),
                   (102, 'male', 'deceased', 3, 4, 'За Иван', 271, '1,2,3,3'),
                   (103, 'female', 'auto', 5, 6, '', 273, NULL),
                   (104, 'male', 'living', 7, 8, '', NULL, NULL),
                   (105, 'male', 'auto', 9, 10, '', NULL, NULL),
                   (106, 'male', 'auto', 11, 12, '', NULL, NULL);
        INSERT INTO person_name (id, person_id, kind, given, surname, nickname, date_sort)
            VALUES (301, 101, 'main', 'Петър', 'Желев', '', NULL),
                   (302, 102, 'main', 'Иван', 'Желев', 'Ванко', NULL),
                   (307, 102, 'alias', 'Джон', '', '', 9),
                   (303, 103, 'main', 'Мария', 'Желева', '', NULL),
                   (304, 104, 'main', 'Стоян', 'Желев', '', NULL),
                   (305, 105, 'main', 'Петко', 'Желев', '', NULL),
                   (306, 106, 'main', 'Кольо', '', '', NULL);
        INSERT INTO family (id, kind, partner1_id, partner2_id, note)
            VALUES (311, 'marriage', 101, NULL, ''), (312, 'marriage', 102, 103, 'За двойката'),
                   (313, 'unknown', 104, NULL, '');
        INSERT INTO family_child (id, family_id, person_id, relation1, relation2, inherit1, inherit2)
            VALUES (321, 311, 102, 'biological', 'unknown', 'auto', 'auto'),
                   (322, 312, 104, 'biological', 'step', 'on', 'on'),
                   (323, 313, 105, 'adopted', 'biological', 'on', 'auto');
        INSERT INTO event (id, person_id, family_id, kind, custom_kind, date_sort, place_id,
                           description, note, time, registered, both_rites)
            VALUES (331, 102, NULL, 'birth', '', 19, 241, 'Роден', 'Бележка', '10:30', '1901', 1),
                   (332, NULL, 312, 'church_marriage', '', 20, 241, '', '', NULL, NULL, 0),
                   (333, 101, NULL, 'death', '', 21, 243, '', '', NULL, NULL, 0),
                   (334, 104, NULL, 'other', 'Кумство', 22, NULL, '', '', NULL, NULL, 0);
        INSERT INTO citation (id, source_id, person_id, name_id, event_id, family_id, page,
                              date_sort, reliability, note)
            VALUES (341, 231, 102, NULL, NULL, NULL, 'с. 1', 23, 3, 'Бележка'),
                   (342, 231, NULL, 307, NULL, NULL, 'с. 2', NULL, NULL, ''),
                   (343, 231, NULL, NULL, 331, NULL, 'с. 3', NULL, NULL, ''),
                   (344, 231, NULL, NULL, NULL, 312, 'с. 4', NULL, NULL, ''),
                   (345, 233, 101, NULL, NULL, NULL, 'с. 5', NULL, NULL, '');
        INSERT INTO media_link (id, media_id, person_id, family_id, event_id, source_id, place_id, tag)
            VALUES (351, 271, 102, NULL, NULL, NULL, NULL, '1,1,5,5'),
                   (352, 271, 104, NULL, NULL, NULL, NULL, NULL),
                   (353, 271, 101, NULL, NULL, NULL, NULL, '6,6,5,5'),
                   (354, 272, NULL, NULL, NULL, NULL, 242, NULL),
                   (355, 274, NULL, NULL, NULL, 231, NULL, NULL),
                   (356, 273, 103, NULL, NULL, NULL, NULL, NULL);
        INSERT INTO association (id, person_id, associate_id, role, custom_role, event_id)
            VALUES (361, 102, 104, 'other', 'Съсед', 333), (362, 102, 106, 'kum', '', 332),
                   (363, 104, 105, 'friend', '', 334);
        INSERT INTO person_label (id, person_id, label_id) VALUES (371, 102, 201), (372, 101, 202);
        INSERT INTO person_clan (id, person_id, clan_id, granted)
            VALUES (381, 101, 211, 1), (382, 101, 212, 1), (383, 102, 212, 0);
        INSERT INTO task (id, title, description, created_at, done_at)
            VALUES (391, 'Провери', 'Описание', 31, 32), (392, 'Чужда', '', 33, NULL);
        INSERT INTO task_person (id, task_id, person_id)
            VALUES (393, 391, 102), (394, 391, 101), (395, 392, 101);
        INSERT INTO task_source (id, task_id, source_id) VALUES (396, 391, 232), (397, 392, 233);
        INSERT INTO dismissed_issue (id, key)
            VALUES (401, 'a:102::'), (402, 'b:102:104:331'), (403, 'c:102:101:'),
                   (404, 'd:102::333'), (405, 'e:101::');
        INSERT INTO not_duplicate (id, kind, first_id, second_id)
            VALUES (411, 'person', 102, 104), (412, 'person', 101, 102), (413, 'place', 241, 249),
                   (414, 'place', 241, 243), (415, 'source', 231, 232);
        UPDATE tree_setting SET main_person_id = 102, note = 'За дървото';
    ";

    fn sample() -> (TempDir, TreeFile) {
        let (dir, tree) = new_tree();
        tree.conn.execute_batch(TREE).unwrap();
        (dir, tree)
    }

    fn copy(tree: &TreeFile, people: &[i64]) -> (TempDir, TreeFile) {
        let (dir, mut target) = new_tree();
        tree.copy_people_to(people, &mut target).unwrap();
        let broken: i64 = target
            .conn
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(broken, 0);
        (dir, target)
    }

    fn tables(conn: &Connection) -> Vec<String> {
        conn.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    /// Every row of a query as text, with "|" between the values and "-" for NULL.
    fn read(tree: &TreeFile, sql: &str) -> Vec<String> {
        let mut stmt = tree.conn.prepare(sql).unwrap();
        let width = stmt.column_count();
        stmt.query_map([], |row| {
            let values: Vec<String> = (0..width)
                .map(|index| {
                    Ok(match row.get::<_, Value>(index)? {
                        Value::Null => "-".to_string(),
                        Value::Integer(value) => value.to_string(),
                        Value::Real(value) => value.to_string(),
                        Value::Text(value) => value,
                        Value::Blob(value) => format!("{value:?}"),
                    })
                })
                .collect::<rusqlite::Result<_>>()?;
            Ok(values.join("|"))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
    }

    /// Everything in the file, table by table.
    fn dump(tree: &TreeFile) -> Vec<(String, Vec<String>)> {
        tables(&tree.conn)
            .into_iter()
            .map(|table| {
                let rows = read(tree, &format!("SELECT * FROM {table} ORDER BY 1, 2"));
                (table, rows)
            })
            .collect()
    }

    fn named(tree: &TreeFile, given: &str) -> i64 {
        tree.conn
            .query_row(
                "SELECT person_id FROM person_name WHERE given = ?1",
                [given],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn knows_every_table_and_column() {
        // Copied by code of their own, or left out on purpose.
        let own: &[(&str, &[&str])] = &[
            ("media_file", FILE_COLUMNS),
            ("media_chunk", &["file_id", "seq", "data"]),
            ("dismissed_issue", &["key"]),
            ("not_duplicate", &["kind", "first_id", "second_id"]),
            // The note is of the whole tree and stays there.
            ("tree_setting", &["main_person_id", "note"]),
            // A cache.
            ("media_avatar", &["file_id", "crop", "data"]),
            // About the file itself.
            ("tree_meta", &["key", "value"]),
        ];
        let mut known: BTreeMap<String, BTreeSet<String>> = own
            .iter()
            .map(|(table, columns)| {
                let columns = columns.iter().map(ToString::to_string).collect();
                (table.to_string(), columns)
            })
            .collect();
        for table in TABLES {
            let references = table
                .ids
                .iter()
                .chain(table.maybe)
                .map(|(column, _)| column);
            let columns = table.plain.iter().chain(references);
            known.insert(
                table.name.into(),
                columns.map(ToString::to_string).collect(),
            );
        }

        let (_dir, tree) = new_tree();
        let real: BTreeMap<String, BTreeSet<String>> = tables(&tree.conn)
            .into_iter()
            .map(|table| {
                let sql = format!("SELECT name FROM pragma_table_info('{table}')");
                let mut columns: BTreeSet<String> = read(&tree, &sql).into_iter().collect();
                columns.remove("id");
                (table, columns)
            })
            .collect();
        assert_eq!(known, real, "teach copy.rs the new table or column");

        // The references are to the right tables.
        for table in TABLES {
            let listed: BTreeSet<String> = table
                .ids
                .iter()
                .chain(table.maybe)
                .map(|(column, to)| format!("{column}|{to}"))
                .collect();
            let sql = format!(
                "SELECT \"from\", \"table\" FROM pragma_foreign_key_list('{}')",
                table.name
            );
            let real: BTreeSet<String> = read(&tree, &sql).into_iter().collect();
            assert_eq!(listed, real, "{}", table.name);
        }
    }

    #[test]
    fn copying_everybody_loses_only_what_nobody_uses() {
        let (_dir, tree) = sample();
        let (_dir2, copied) = copy(&tree, &[101, 102, 103, 104, 105, 106, 102]);
        for table in TABLES {
            // The ids differ, the rest is the same.
            let sql = format!(
                "SELECT {} FROM {} ORDER BY id",
                if table.plain.is_empty() {
                    "count(*)".into()
                } else {
                    table.plain.join(", ")
                },
                table.name
            );
            let sort = |mut rows: Vec<String>| {
                rows.sort();
                rows
            };
            assert_eq!(
                sort(read(&copied, &sql)),
                sort(read(&tree, &sql)),
                "{}",
                table.name
            );
        }
        for table in [
            "media_file",
            "media_chunk",
            "dismissed_issue",
            "not_duplicate",
        ] {
            let sql = format!("SELECT count(*) FROM {table}");
            assert_eq!(read(&copied, &sql), read(&tree, &sql), "{table}");
        }
    }

    #[test]
    fn copies_a_man_and_his_descendants_with_what_is_theirs() {
        let (_dir, tree) = sample();
        let before = dump(&tree);
        let (_dir2, copied) = copy(&tree, &[102, 104, 105]);
        assert_eq!(dump(&tree), before, "the old tree is the same");

        let all = |sql| read(&copied, sql);
        assert_eq!(
            all("SELECT given, nickname, kind, date_sort FROM person_name ORDER BY id"),
            [
                "Иван|Ванко|main|-",
                "Стоян||main|-",
                "Петко||main|-",
                "Джон||alias|9"
            ]
        );
        assert_eq!(
            all("SELECT sex, living, created_at, updated_at, note, photo_crop FROM person"),
            [
                "male|deceased|3|4|За Иван|1,2,3,3",
                "male|living|7|8||-",
                "male|auto|9|10||-"
            ]
        );
        // The wife and the parents' couple are not there.
        assert_eq!(
            all("SELECT f.kind, a.given, f.partner2_id, f.note, c.given,
                        l.relation1, l.relation2, l.inherit1, l.inherit2
                 FROM family f
                 JOIN person_name a ON a.person_id = f.partner1_id AND a.kind = 'main'
                 JOIN family_child l ON l.family_id = f.id
                 JOIN person_name c ON c.person_id = l.person_id
                 ORDER BY f.id"),
            [
                "marriage|Иван|-|За двойката|Стоян|biological|step|on|auto",
                "unknown|Стоян|-||Петко|adopted|biological|on|auto"
            ]
        );
        assert_eq!(
            all(
                "SELECT n.given, e.family_id IS NULL, e.kind, e.custom_kind, e.date_sort, p.name,
                        e.description, e.note, e.time, e.registered, e.both_rites
                 FROM event e LEFT JOIN place p ON p.id = e.place_id
                 LEFT JOIN person_name n ON n.person_id = e.person_id AND n.kind = 'main'
                 ORDER BY e.id"
            ),
            [
                "Иван|1|birth||19|Бояна|Роден|Бележка|10:30|1901|1",
                "-|0|church_marriage||20|Бояна|||-|-|0",
                "Стоян|1|other|Кумство|22|-|||-|-|0"
            ]
        );
        assert_eq!(
            all(
                "SELECT c.page, s.title, r.name, c.person_id IS NULL, c.name_id IS NULL,
                        c.event_id IS NULL, c.family_id IS NULL, c.date_sort, c.reliability, c.note
                 FROM citation c JOIN source s ON s.id = c.source_id
                 JOIN repository r ON r.id = s.repository_id ORDER BY c.id"
            ),
            [
                "с. 1|Регистър|Архив|0|1|1|1|23|3|Бележка",
                "с. 2|Регистър|Архив|1|0|1|1|-|-|",
                "с. 3|Регистър|Архив|1|1|0|1|-|-|",
                "с. 4|Регистър|Архив|1|1|1|0|-|-|"
            ]
        );
        // The other source came with the task.
        assert_eq!(
            all("SELECT title FROM source ORDER BY id"),
            ["Регистър", "За задачата"]
        );
        // Пловдив came with the photo and brought the document along.
        assert_eq!(
            all("SELECT p.name, up.name, p.latitude, p.longitude, p.note
                 FROM place p LEFT JOIN place up ON up.id = p.parent_id ORDER BY p.name"),
            [
                "Бояна|България|-|-|",
                "България|-|42.5|25.25|Бележка",
                "Пловдив|България|-|-|"
            ]
        );
        assert_eq!(
            all("SELECT name, date_sort, note FROM place_name"),
            ["Бояново|5|Старо"]
        );
        assert_eq!(
            all(
                "SELECT m.file_name, m.title, m.date_sort, p.name, m.description, m.note,
                        m.added_at, hex(f.sha256), f.size, f.mime, hex(f.thumbnail), f.width,
                        (SELECT group_concat(hex(data), '') FROM
                         (SELECT data FROM media_chunk WHERE file_id = f.id ORDER BY seq))
                 FROM media m JOIN media_file f ON f.id = m.file_id
                 LEFT JOIN place p ON p.id = m.place_id ORDER BY m.id"
            ),
            [
                "a.png|Снимка|7|Пловдив|Описание|Бележка|11|01|5|image/png|AA|30|0102030405",
                "b.txt||-|Бояна|||12|02|2|text/plain||-|0607",
                "same.png||-|-|||14|01|5|image/png|AA|30|0102030405"
            ]
        );
        assert_eq!(all("SELECT count(*) FROM media_file"), ["2"]);
        assert_eq!(all("SELECT count(*) FROM media_avatar"), ["0"]);
        assert_eq!(
            all("SELECT m.file_name, n.given, s.title, p.name, l.tag
                 FROM media_link l JOIN media m ON m.id = l.media_id
                 LEFT JOIN person_name n ON n.person_id = l.person_id AND n.kind = 'main'
                 LEFT JOIN source s ON s.id = l.source_id
                 LEFT JOIN place p ON p.id = l.place_id ORDER BY l.id"),
            [
                "a.png|Иван|-|-|1,1,5,5",
                "a.png|Стоян|-|-|-",
                "b.txt|-|-|Пловдив|-",
                "same.png|-|Регистър|-|-"
            ]
        );
        assert_eq!(
            all("SELECT m.file_name FROM person p JOIN media m ON m.id = p.photo_id"),
            ["a.png"]
        );
        // The event of the first one is of the father, so the relation stays without it.
        assert_eq!(
            all(
                "SELECT a.given, b.given, r.role, r.custom_role, e.custom_kind
                 FROM association r
                 JOIN person_name a ON a.person_id = r.person_id AND a.kind = 'main'
                 JOIN person_name b ON b.person_id = r.associate_id
                 LEFT JOIN event e ON e.id = r.event_id ORDER BY r.id"
            ),
            ["Иван|Стоян|other|Съсед|-", "Стоян|Петко|friend||Кумство"]
        );
        assert_eq!(
            all("SELECT l.name, l.color, n.given FROM label l
                 JOIN person_label p ON p.label_id = l.id
                 JOIN person_name n ON n.person_id = p.person_id AND n.kind = 'main'"),
            ["Проверен|red|Иван"]
        );
        assert_eq!(all("SELECT count(*) FROM label"), ["1"]);
        assert_eq!(
            all("SELECT name, color, note FROM clan"),
            ["Желеви|green|Бележка за рода"]
        );
        assert_eq!(
            all("SELECT title, description, created_at, done_at FROM task"),
            ["Провери|Описание|31|32"]
        );
        assert_eq!(
            all("SELECT n.given FROM task_person t
                 JOIN person_name n ON n.person_id = t.person_id AND n.kind = 'main'"),
            ["Иван"]
        );
        assert_eq!(
            all("SELECT s.title FROM task_source t JOIN source s ON s.id = t.source_id"),
            ["За задачата"]
        );
        assert_eq!(
            all("SELECT n.given, t.note FROM tree_setting t
                 JOIN person_name n ON n.person_id = t.main_person_id AND n.kind = 'main'"),
            ["Иван|"]
        );
        assert!(!copied.has_changes());
    }

    #[test]
    fn findings_and_pairs_follow_the_new_ids() {
        let (_dir, tree) = sample();
        let (_dir2, copied) = copy(&tree, &[102, 104, 105]);
        let [ivan, stoyan] = ["Иван", "Стоян"].map(|given| named(&copied, given));
        let birth = &read(&copied, "SELECT id FROM event WHERE kind = 'birth'")[0];
        assert_eq!(
            read(&copied, "SELECT key FROM dismissed_issue ORDER BY key"),
            [format!("a:{ivan}::"), format!("b:{ivan}:{stoyan}:{birth}")]
        );
        // България is written before Бояна, so that pair is turned around.
        assert_eq!(
            read(
                &copied,
                "SELECT n.kind, coalesce(a.name, s.title), coalesce(b.name, z.title)
                 FROM not_duplicate n
                 LEFT JOIN place a ON n.kind = 'place' AND a.id = n.first_id
                 LEFT JOIN place b ON n.kind = 'place' AND b.id = n.second_id
                 LEFT JOIN source s ON n.kind = 'source' AND s.id = n.first_id
                 LEFT JOIN source z ON n.kind = 'source' AND z.id = n.second_id
                 ORDER BY n.id"
            ),
            [
                "person|-|-",
                "place|България|Бояна",
                "source|Регистър|За задачата"
            ]
        );
    }

    #[test]
    fn checks_the_chosen_people() {
        let (_dir, tree) = sample();
        let (_dir2, mut target) = new_tree();
        let mut code = |people: &[i64]| tree.copy_people_to(people, &mut target).unwrap_err().code;
        assert_eq!(code(&[]), ErrorCode::InvalidInput);
        assert_eq!(code(&[102, 999]), ErrorCode::RecordNotFound);
    }

    #[test]
    fn the_main_person_stays_behind_when_not_chosen() {
        let (_dir, tree) = sample();
        let (_dir2, copied) = copy(&tree, &[104]);
        assert_eq!(copied.main_person().unwrap(), None);
        assert_eq!(read(&copied, "SELECT count(*) FROM family"), ["0"]);
    }

    #[test]
    fn a_file_the_target_has_is_used_as_it_is() {
        let (_dir, tree) = sample();
        let (_dir2, mut target) = copy(&tree, &[103]);
        tree.copy_people_to(&[103], &mut target).unwrap();
        for (table, rows) in [("person", "2"), ("media", "2"), ("media_file", "1")] {
            let sql = format!("SELECT count(*) FROM {table}");
            assert_eq!(read(&target, &sql), [rows], "{table}");
        }
        assert_eq!(read(&target, "SELECT hex(data) FROM media_chunk"), ["08"]);
    }

    /// Петър (Желеви) with the sons Иван and Васил, and Иван's son Стоян.
    fn line() -> (TempDir, TreeFile, [i64; 4], i64) {
        let (dir, mut tree) = new_tree();
        let petar = man(&mut tree, "Петър");
        let ivan = son(&mut tree, petar, "Иван");
        let vasil = son(&mut tree, petar, "Васил");
        let stoyan = son(&mut tree, ivan, "Стоян");
        let id = tree.create_clan(clan("Желеви"), Some(petar)).unwrap();
        (dir, tree, [petar, ivan, vasil, stoyan], id)
    }

    fn clans(tree: &TreeFile, given: &str) -> Vec<String> {
        clans_of(tree, named(tree, given))
    }

    #[test]
    fn a_clan_without_its_founder_is_given_by_hand() {
        let (_dir, tree, [petar, ivan, vasil, stoyan], _) = line();
        let (_dir2, copied) = copy(&tree, &[ivan, stoyan]);
        assert_eq!(clans(&copied, "Иван"), ["Желеви"]);
        assert_eq!(clans(&copied, "Стоян"), ["Желеви от Иван"]);

        // Brothers, still in the couple of their father, each get it.
        let (_dir3, copied) = copy(&tree, &[ivan, vasil, stoyan]);
        assert_eq!(clans(&copied, "Иван"), ["Желеви"]);
        assert_eq!(clans(&copied, "Васил"), ["Желеви"]);
        assert_eq!(clans(&copied, "Стоян"), ["Желеви от Иван"]);

        // With the founder nothing changes; with a gap in the line only the last one gets it.
        let (_dir4, copied) = copy(&tree, &[petar, vasil, stoyan]);
        assert_eq!(clans(&copied, "Петър"), ["Желеви"]);
        assert_eq!(clans(&copied, "Васил"), ["Желеви от Петър"]);
        assert_eq!(clans(&copied, "Стоян"), ["Желеви"]);
    }

    #[test]
    fn a_clan_taken_off_stays_off() {
        let (_dir, mut tree, [petar, ivan, _, stoyan], id) = line();
        let other = tree.create_clan(clan("Други"), Some(petar)).unwrap();
        tree.edit(ChangeLabel::new(Action::EditClans, ""), |edit| {
            set_mark(edit, stoyan, id, Some(false))?;
            set_mark(edit, ivan, other, Some(false))
        })
        .unwrap();
        let (_dir2, copied) = copy(&tree, &[ivan, stoyan]);
        assert_eq!(clans(&copied, "Иван"), ["Желеви"]);
        assert!(clans(&copied, "Стоян").is_empty());
        assert_eq!(read(&copied, "SELECT name FROM clan"), ["Желеви"]);
        assert_eq!(
            read(&copied, "SELECT granted FROM person_clan ORDER BY granted"),
            ["0", "1"]
        );
    }

    #[test]
    fn a_loop_of_fathers_ends() {
        // Two men who are each other's father, with a clan from a third one.
        let (_dir, mut tree) = new_tree();
        let petar = man(&mut tree, "Петър");
        let ivan = son(&mut tree, petar, "Иван");
        let stoyan = son(&mut tree, ivan, "Стоян");
        tree.create_clan(clan("Желеви"), Some(petar)).unwrap();
        let of_stoyan = child(&mut tree, stoyan, "Ана", Sex::Female);
        let couple = couples(&tree, stoyan)[0];
        tree.conn
            .execute(
                "INSERT INTO family_child (family_id, person_id) VALUES (?1, ?2)",
                [couple, ivan],
            )
            .unwrap();
        let (_dir2, copied) = copy(&tree, &[ivan, stoyan, of_stoyan]);
        assert_eq!(clans(&copied, "Иван"), ["Желеви"]);
        assert_eq!(clans(&copied, "Стоян"), ["Желеви от Иван"]);
        assert_eq!(clans(&copied, "Ана"), ["Желеви от Иван"]);
    }

    // ---- a whole tree into another (spec 8.3) --------------------------------------

    /// What nobody uses, and couples of one or nobody.
    const UNUSED: &str = "
        INSERT INTO label (id, name, color) VALUES (203, 'Ничий', 'pink');
        INSERT INTO clan (id, name, color) VALUES (213, 'Празен', 'lime');
        INSERT INTO repository (id, name, address, note) VALUES (223, 'Сама', '', '');
        INSERT INTO source (id, title, author, publication, note) VALUES (234, 'Сам', '', '', '');
        INSERT INTO place (id, parent_id, kind, name, note)
            VALUES (230, 244, 'village', 'Под', ''), (244, NULL, 'town', 'Над', '');
        INSERT INTO media_file (id, sha256, size, mime) VALUES (268, x'09', 1, 'text/plain');
        INSERT INTO media_chunk (id, file_id, seq, data) VALUES (269, 268, 0, x'0A');
        INSERT INTO media (id, file_id, kind, file_name, title, description, note, added_at)
            VALUES (275, 268, 'document', 'd.txt', '', '', '', 15);
        INSERT INTO family (id, kind, partner1_id, partner2_id, note)
            VALUES (314, 'unknown', 106, NULL, 'Сам'), (315, 'unknown', NULL, NULL, '');
        INSERT INTO task (id, title, description, created_at) VALUES (398, 'Свободна', '', 34);
    ";

    fn count(tree: &TreeFile, table: &str) -> usize {
        read(tree, &format!("SELECT id FROM {table}")).len()
    }

    /// The rows of the tables that undo restores: the files stay until the tree closes,
    /// and the avatars are a cache.
    fn records(tree: &TreeFile) -> Vec<(String, Vec<String>)> {
        let mut all = dump(tree);
        let own = ["media_file", "media_chunk", "media_avatar"];
        all.retain(|(table, _)| !own.contains(&table.as_str()));
        all
    }

    fn assert_whole(tree: &TreeFile) {
        let broken = read(
            tree,
            "SELECT \"table\", rowid FROM pragma_foreign_key_check",
        );
        assert!(broken.is_empty(), "{broken:?}");
    }

    fn copies_before_adding(tree: &TreeFile) -> Vec<std::path::PathBuf> {
        let name = format!("{}{}", tree.name(), crate::backup::FOLDER_SUFFIX);
        let folder = tree.path().with_file_name(name);
        let Ok(entries) = std::fs::read_dir(folder) else {
            return Vec::new();
        };
        entries
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.to_string_lossy().contains(crate::backup::ADD_SUFFIX))
            .collect()
    }

    #[test]
    fn adds_everything_from_another_tree_as_one_step() {
        let (_dir, source) = sample();
        source.conn.execute_batch(UNUSED).unwrap();
        // The same ids are taken in the open tree.
        let (_dir2, mut tree) = sample();
        let source_before = dump(&source);
        let before = records(&tree);
        let counts: Vec<usize> = TABLES
            .iter()
            .map(|table| count(&tree, table.name))
            .collect();

        let added = tree.add_tree(&source, "Петрови").unwrap();
        assert_eq!(added.people, 6);
        let last = LastIds {
            person: 106,
            place: 249,
            source: 233,
        };
        assert_eq!(added.last, last);
        assert_whole(&tree);
        assert_eq!(dump(&source), source_before, "the added tree is the same");

        for (table, before) in TABLES.iter().zip(counts) {
            let expected = match table.name {
                // Those with the same name became one.
                "label" | "clan" => before + 1,
                name => before + count(&source, name),
            };
            assert_eq!(count(&tree, table.name), expected, "{}", table.name);
        }
        for (table, expected) in [
            ("media_file", 4),
            ("media_chunk", 5),
            ("dismissed_issue", 10),
            ("not_duplicate", 10),
        ] {
            assert_eq!(count(&tree, table), expected, "{table}");
        }
        // The columns too: the added rows of each table are those of the source.
        for table in TABLES.iter().filter(|table| !table.plain.is_empty()) {
            if ["label", "clan"].contains(&table.name) {
                continue;
            }
            let sorted = |tree: &TreeFile, last: &str| {
                let sql = format!(
                    "SELECT {} FROM {} WHERE id > {last}",
                    table.plain.join(", "),
                    table.name
                );
                let mut rows = read(tree, &sql);
                rows.sort();
                rows
            };
            let old = &before
                .iter()
                .find(|(name, _)| name == table.name)
                .unwrap()
                .1;
            let last = old
                .iter()
                .map(|row| row.split('|').next().unwrap().parse::<i64>().unwrap())
                .max()
                .unwrap();
            assert_eq!(
                sorted(&tree, &last.to_string()),
                sorted(&source, "0"),
                "{}",
                table.name
            );
        }
        // A place is written after the one it lies in, also when its id was lower.
        assert_eq!(
            read(
                &tree,
                "SELECT up.name FROM place p JOIN place up ON up.id = p.parent_id
                 WHERE p.name = 'Под'"
            ),
            ["Над"]
        );
        assert_eq!(tree.main_person().unwrap(), Some(102));
        assert_eq!(
            tree.tree_note().unwrap(),
            "За дървото",
            "the same note once"
        );

        // The copy has the tree from before.
        let copies = copies_before_adding(&tree);
        assert_eq!(copies.len(), 1, "{copies:?}");
        let copy = TreeFile::open(&copies[0]).unwrap();
        assert_eq!(records(&copy), before);
        copy.close().unwrap();

        // One step back and forth.
        let after = dump(&tree);
        let label = tree.history_state().undo.unwrap();
        assert_eq!(label, ChangeLabel::new(Action::AddTree, "Петрови"));
        assert!(tree.undo().unwrap());
        assert_eq!(tree.history_state().undo, None);
        assert_eq!(records(&tree), before);
        assert!(tree.redo().unwrap());
        assert_eq!(dump(&tree), after);
        assert_whole(&tree);

        // Every add makes a copy.
        tree.add_tree(&source, "Петрови").unwrap();
        assert_eq!(copies_before_adding(&tree).len(), 2);
    }

    #[test]
    fn labels_and_clans_with_the_same_name_become_one() {
        let (_dir, source) = new_tree();
        // The app does not allow two names that differ only by case; a file may have them.
        source
            .conn
            .execute_batch(
                "INSERT INTO person (id, sex, created_at, updated_at)
                     VALUES (1, 'male', 0, 0), (2, 'male', 0, 0);
                 INSERT INTO person_name (person_id, kind, given)
                     VALUES (1, 'main', 'Иван'), (2, 'main', 'Петър');
                 INSERT INTO label (id, name, color)
                     VALUES (1, 'ПРОВЕРЕН', 'red'), (2, 'проверен', 'lime'),
                            (3, 'Нов', 'red'), (4, 'НОВ', 'blue');
                 INSERT INTO person_label (person_id, label_id)
                     VALUES (1, 1), (1, 2), (1, 3), (1, 4), (2, 2);
                 INSERT INTO clan (id, name, color, note)
                     VALUES (1, 'желеви', 'red', 'От Баня'), (2, 'ЖЕЛЕВИ', 'blue', ''),
                            (3, 'Други', 'pink', 'Нови');
                 INSERT INTO person_clan (person_id, clan_id, granted)
                     VALUES (1, 1, 0), (1, 2, 1), (2, 3, 1);
                 UPDATE tree_setting SET note = 'Добавено', main_person_id = 1;",
            )
            .unwrap();
        let (_dir2, mut tree) = new_tree();
        tree.conn
            .execute_batch(
                "INSERT INTO label (id, name, color) VALUES (7, 'Проверен', 'green');
                 INSERT INTO clan (id, name, color, note) VALUES (8, 'Желеви', 'green', 'Наши');
                 UPDATE tree_setting SET note = 'Старо';",
            )
            .unwrap();
        tree.add_tree(&source, "x").unwrap();

        assert_eq!(
            read(&tree, "SELECT name, color FROM label ORDER BY id"),
            ["Проверен|green", "Нов|red"]
        );
        assert_eq!(
            read(
                &tree,
                "SELECT n.given, l.name FROM person_label p JOIN label l ON l.id = p.label_id
                 JOIN person_name n ON n.person_id = p.person_id ORDER BY 1, l.id"
            ),
            ["Иван|Проверен", "Иван|Нов", "Петър|Проверен"]
        );
        assert_eq!(
            read(&tree, "SELECT name, color, note FROM clan ORDER BY id"),
            ["Желеви|green|Наши\nОт Баня", "Други|pink|Нови"]
        );
        // Taken off one of the two names, but held by the other.
        assert_eq!(clans(&tree, "Иван"), ["Желеви"]);
        assert_eq!(clans(&tree, "Петър"), ["Други"]);
        assert_eq!(count(&tree, "person_clan"), 2);
        assert_eq!(tree.tree_note().unwrap(), "Старо\nДобавено");
        assert_eq!(tree.main_person().unwrap(), None);

        tree.undo().unwrap();
        assert_eq!(read(&tree, "SELECT note FROM clan"), ["Наши"]);
        assert_eq!(tree.tree_note().unwrap(), "Старо");
    }

    #[test]
    fn joined_clan_notes_fit_the_form() {
        let with_note = |letter: &str| {
            let (dir, mut tree) = new_tree();
            let mut data = clan("Желеви");
            data.note = letter.repeat(MAX_CLAN_NOTE_CHARS - 10);
            let id = tree.create_clan(data, None).unwrap();
            (dir, tree, id)
        };
        let (_dir, source, _) = with_note("б");
        let (_dir2, mut tree, id) = with_note("а");
        tree.add_tree(&source, "x").unwrap();
        let note = tree.clans().unwrap().clans[0].data.note.clone();
        assert_eq!(note.chars().count(), MAX_CLAN_NOTE_CHARS);
        assert!(note.starts_with('а') && note.ends_with("а\nббббббббб"));
        let mut data = clan("Желеви");
        data.note = note;
        tree.update_clan(id, data).unwrap();
    }

    const KINDS: [DuplicateKind; 3] = [
        DuplicateKind::Person,
        DuplicateKind::Place,
        DuplicateKind::Source,
    ];

    /// `count` people, places and sources that look the same, with ids from 1.
    fn alike(count: i64) -> (TempDir, TreeFile) {
        let (dir, tree) = new_tree();
        for id in 1..=count {
            tree.conn
                .execute_batch(&format!(
                    "INSERT INTO person (id, sex, created_at, updated_at)
                         VALUES ({id}, 'male', 0, 0);
                     INSERT INTO person_name (person_id, kind, given, surname)
                         VALUES ({id}, 'main', 'Иван', 'Петров');
                     INSERT INTO place (id, kind, name, note) VALUES ({id}, 'town', 'Елена', '');
                     INSERT INTO source (id, title, author, publication, note)
                         VALUES ({id}, 'Регистър', '', '', '');"
                ))
                .unwrap();
        }
        (dir, tree)
    }

    fn mark_first_two(tree: &mut TreeFile) {
        for kind in KINDS {
            tree.mark_not_duplicates(kind, 1, 2).unwrap();
        }
    }

    /// Deletes the alike records `id` like older versions did: their marks stay.
    fn delete_alike(tree: &mut TreeFile, id: i64) {
        tree.conn
            .execute_batch("CREATE TEMP TABLE old_mark AS SELECT * FROM not_duplicate")
            .unwrap();
        tree.delete_person(id).unwrap();
        tree.delete_place(id).unwrap();
        tree.delete_source(id).unwrap();
        tree.conn
            .execute_batch(
                "INSERT OR IGNORE INTO not_duplicate SELECT * FROM old_mark;
                 DROP TABLE old_mark;",
            )
            .unwrap();
    }

    #[test]
    fn marks_of_deleted_records_do_not_hide_new_pairs() {
        let (_dir, source) = alike(1);
        let (_dir2, mut tree) = alike(3);
        mark_first_two(&mut tree);
        for kind in KINDS {
            tree.mark_not_duplicates(kind, 1, 3).unwrap();
        }
        // The added ones get the id 3; the mark of 1 and 2 is still needed.
        delete_alike(&mut tree, 3);
        let before = records(&tree);
        tree.add_tree(&source, "x").unwrap();
        for kind in KINDS {
            let pairs: Vec<_> = tree.duplicates(kind).unwrap();
            let pairs: Vec<_> = pairs.iter().map(|pair| (pair.first, pair.second)).collect();
            assert_eq!(pairs, [(1, 3), (2, 3)], "{kind:?}");
        }
        assert!(tree.undo().unwrap());
        assert_eq!(records(&tree), before);
    }

    #[test]
    fn marks_of_deleted_records_do_not_stop_the_add() {
        let (_dir, mut source) = alike(2);
        mark_first_two(&mut source);
        let (_dir2, mut tree) = alike(2);
        mark_first_two(&mut tree);
        delete_alike(&mut tree, 2);
        delete_alike(&mut tree, 1);
        let before = records(&tree);
        tree.add_tree(&source, "x").unwrap();
        assert_eq!(
            read(
                &tree,
                "SELECT kind, first_id, second_id FROM not_duplicate ORDER BY kind"
            ),
            ["person|1|2", "place|1|2", "source|1|2"]
        );
        assert!(tree.undo().unwrap());
        assert_eq!(records(&tree), before);
        assert!(tree.redo().unwrap());
        assert_eq!(count(&tree, "not_duplicate"), 3);
    }

    #[test]
    fn a_tree_without_people_can_be_added() {
        let (_dir, source) = new_tree();
        source
            .conn
            .execute_batch("INSERT INTO place (kind, name, note) VALUES ('town', 'Елена', '')")
            .unwrap();
        let (_dir2, mut tree) = new_tree();
        let added = tree.add_tree(&source, "места").unwrap();
        assert_eq!((added.people, added.last.place), (0, 0));
        assert_eq!(read(&tree, "SELECT name FROM place"), ["Елена"]);
    }

    #[test]
    fn nothing_is_added_without_a_copy() {
        let (_dir, source) = sample();
        let (_dir2, mut tree) = new_tree();
        let name = format!("{}{}", tree.name(), crate::backup::FOLDER_SUFFIX);
        let folder = tree.path().with_file_name(name);
        std::fs::write(&folder, "in the way").unwrap();
        let before = dump(&tree);
        let error = tree.add_tree(&source, "x").unwrap_err();
        assert_eq!(error.code, ErrorCode::BackupFolder);
        assert!(error.message.starts_with(&*folder.to_string_lossy()));
        assert_eq!(dump(&tree), before);
        assert!(!tree.has_changes());
    }

    #[test]
    fn adds_ten_thousand_people_to_ten_thousand_quickly() {
        const PEOPLE: usize = 10_000;
        let (_dir, mut source) = new_tree();
        source.add_sample_people(PEOPLE as u32, 1).unwrap();
        let (_dir2, mut tree) = new_tree();
        tree.add_sample_people(PEOPLE as u32, 2).unwrap();
        let timed = |what: &str, f: &mut dyn FnMut()| {
            let started = std::time::Instant::now();
            f();
            let time = started.elapsed();
            println!("{what}: {time:?}");
            assert!(time.as_secs_f64() < 10.0, "{what} took {time:?}");
        };
        timed("add", &mut || {
            tree.add_tree(&source, "x").unwrap();
        });
        assert_eq!(count(&tree, "person"), 2 * PEOPLE);
        timed("undo", &mut || assert!(tree.undo().unwrap()));
        assert_eq!(count(&tree, "person"), PEOPLE);
        timed("redo", &mut || assert!(tree.redo().unwrap()));
        assert_eq!(count(&tree, "person"), 2 * PEOPLE);
    }

    /// Counts the instructions SQLite runs on a connection from now on, in hundreds.
    /// Unlike the time, this does not depend on how busy the machine is.
    fn count_work(conn: &mut Connection, work: &Arc<AtomicU64>) {
        let work = Arc::clone(work);
        let handler = move || {
            work.fetch_add(1, Ordering::Relaxed);
            false
        };
        conn.progress_handler(100, Some(handler)).unwrap();
    }

    #[test]
    fn copies_ten_thousand_people_quickly() {
        const PEOPLE: i64 = 10_000;
        let (_dir, mut tree) = new_tree();
        tree.add_sample_people(PEOPLE as u32, 42).unwrap();
        // One long line of fathers with a clan, where every second man is copied, so
        // everybody gets the clan by hand.
        tree.conn
            .execute_batch(
                "UPDATE person SET sex = 'male';
                 INSERT INTO family (id, partner1_id) SELECT id + 100000, id FROM person;
                 INSERT INTO family_child (family_id, person_id)
                     SELECT id - 1 + 100000, id FROM person WHERE id > 1;",
            )
            .unwrap();
        tree.create_clan(clan("Желеви"), Some(1)).unwrap();
        let everybody: Vec<i64> = (1..=PEOPLE).collect();
        let half: Vec<i64> = (1..=PEOPLE).filter(|id| id % 2 == 0).collect();
        for people in [everybody, half] {
            let (_dir2, mut target) = new_tree();
            let work = Arc::new(AtomicU64::new(0));
            count_work(&mut tree.conn, &work);
            count_work(&mut target.conn, &work);
            tree.copy_people_to(&people, &mut target).unwrap();
            let work = work.load(Ordering::Relaxed);
            println!("copy of {}: {work} hundred instructions", people.len());
            assert_eq!(target.clans().unwrap().people.len(), people.len());
            // A few hundred instructions for each person. One query that reads a whole
            // table for each of them would take hundreds of times as many.
            let limit = PEOPLE as u64 * 20;
            assert!(
                work < limit,
                "{work} hundred instructions, the limit is {limit}"
            );
        }
    }
}
