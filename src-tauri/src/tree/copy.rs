//! Copies people from one tree into another (spec 4.4), with everything that belongs to
//! them and with new ids.
//!
//! The rows are copied as they are, so nothing is lost on the way. [`Plan`] decides which
//! rows go along, [`copy_media_files`] copies the contents of the files (outside the
//! history, like `TreeFile::store_file`) and [`copy_records`] the rest, through an
//! [`Edit`]. A new table or column must be added to [`TABLES`]; a test checks that.

use super::TreeFile;
use super::clans::{Holders, Lines, held, holders, set_mark};
use super::history::Edit;
use super::people::person_missing;
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, params_from_iter};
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
        Ok(Self { rows, held })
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
        copy_table(source, edit, table, plan.rows(table.name), &mut ids)?;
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

impl TreeFile {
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
