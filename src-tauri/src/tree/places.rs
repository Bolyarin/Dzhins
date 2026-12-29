//! Places (spec 5.5): a hierarchy (village → municipality → province → country) with
//! old names and coordinates. Every level is a place of its own.

use super::dates::{DateValue, date_from_column, date_values};
use super::duplicates::{DuplicateKind, forget_not_duplicates};
use super::events::EventKind;
use super::history::{Action, ChangeLabel, Edit};
use super::media::{MediaOwner, unlink_all};
use super::people::{MAX_FIELD_CHARS, NameFields, main_name};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Longest note on an old name, in characters.
pub const MAX_NOTE_CHARS: usize = 1000;

/// Most levels in a typed place path ("с. Баня, обл. Пловдив, България" has three).
pub const MAX_PATH_PARTS: usize = 10;

/// A full place name never walks up more levels than this, even if the data is broken.
const MAX_TITLE_PARTS: usize = 20;

text_enum!(PlaceKind {
    Hamlet = "hamlet",
    Village = "village",
    Town = "town",
    Municipality = "municipality",
    District = "district",
    Province = "province",
    Country = "country",
    Other = "other",
});

/// Abbreviations in a typed path that give the type of a new place (spec 5.5).
const KIND_PREFIXES: &[(&str, PlaceKind)] = &[
    ("мах.", PlaceKind::Hamlet),
    ("махала ", PlaceKind::Hamlet),
    ("с.", PlaceKind::Village),
    ("село ", PlaceKind::Village),
    ("гр.", PlaceKind::Town),
    ("град ", PlaceKind::Town),
    ("общ.", PlaceKind::Municipality),
    ("община ", PlaceKind::Municipality),
    ("окол.", PlaceKind::District),
    ("околия ", PlaceKind::District),
    ("обл.", PlaceKind::Province),
    ("област ", PlaceKind::Province),
];

/// An old or other name of a place. `id` is None until it is saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceName {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
    /// When the name was used, usually a period ("до 1934").
    #[serde(default)]
    pub date: Option<DateValue>,
    #[serde(default)]
    pub note: String,
}

/// Everything the place form changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceData {
    pub kind: PlaceKind,
    pub name: String,
    /// The place this one lies in.
    #[serde(default)]
    pub parent_id: Option<i64>,
    #[serde(default)]
    pub latitude: Option<f64>,
    #[serde(default)]
    pub longitude: Option<f64>,
    #[serde(default)]
    pub other_names: Vec<PlaceName>,
    /// A formatted note (HTML; "" for none).
    #[serde(default)]
    pub note: String,
}

impl PlaceData {
    fn cleaned(self) -> AppResult<Self> {
        let name = trimmed_text(&self.name, MAX_FIELD_CHARS, "place name")?;
        if name.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "a place needs a name",
            ));
        }
        check_coordinate(self.latitude, 90.0, "latitude")?;
        check_coordinate(self.longitude, 180.0, "longitude")?;
        let mut other_names = Vec::with_capacity(self.other_names.len());
        for other in self.other_names {
            let name = trimmed_text(&other.name, MAX_FIELD_CHARS, "place name")?;
            if name.is_empty() {
                continue;
            }
            other_names.push(PlaceName {
                name,
                date: other.date.map(DateValue::cleaned).transpose()?.flatten(),
                note: trimmed_text(&other.note, MAX_NOTE_CHARS, "note")?,
                ..other
            });
        }
        Ok(Self {
            name,
            other_names,
            note: super::sources::cleaned_note(&self.note)?,
            ..self
        })
    }
}

fn check_coordinate(value: Option<f64>, limit: f64, what: &str) -> AppResult<()> {
    match value {
        Some(value) if !(value.is_finite() && (-limit..=limit).contains(&value)) => {
            Err(AppError::new(
                ErrorCode::InvalidInput,
                format!("{what} {value} is out of range"),
            ))
        }
        _ => Ok(()),
    }
}

/// An event that happened at a place, shown in the place form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceUse {
    /// The person the event belongs to, or None for a couple's event.
    pub person_id: Option<i64>,
    pub family_id: Option<i64>,
    /// The main name of the person, or of each partner of the couple.
    pub names: Vec<NameFields>,
    pub kind: EventKind,
    pub custom_kind: String,
    pub both_rites: bool,
    pub date: Option<DateValue>,
}

/// A person an event belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceEventPerson {
    pub id: i64,
    pub name: NameFields,
}

/// An event at a place or at a place inside it, shown in the view of the place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceEvent {
    pub id: i64,
    /// Where it happened: the place itself or a place inside it.
    pub place_id: i64,
    /// The person the event belongs to, or each partner of the couple.
    pub people: Vec<PlaceEventPerson>,
    pub kind: EventKind,
    pub custom_kind: String,
    pub both_rites: bool,
    pub date: Option<DateValue>,
}

/// A place as the place form gets it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub id: i64,
    #[serde(flatten)]
    pub data: PlaceData,
    /// The events at this place, by date.
    pub usage: Vec<PlaceUse>,
}

/// A place in the list of places (and in the suggestions while typing).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceSummary {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub kind: PlaceKind,
    pub name: String,
    pub other_names: Vec<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    /// In how many events the place is used.
    pub event_count: i64,
}

impl TreeFile {
    pub fn list_places(&self) -> AppResult<Vec<PlaceSummary>> {
        let mut other_names: HashMap<i64, Vec<String>> = HashMap::new();
        let mut stmt = self.conn.prepare(
            "SELECT place_id, name FROM place_name
             ORDER BY place_id, date_sort IS NULL, date_sort, id",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get(1)?)))?;
        for row in rows {
            let (place_id, name) = row?;
            other_names.entry(place_id).or_default().push(name);
        }

        let mut event_counts: HashMap<i64, i64> = HashMap::new();
        let mut stmt = self.conn.prepare(
            "SELECT place_id, count(*) FROM event WHERE place_id IS NOT NULL GROUP BY place_id",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get(1)?)))?;
        for row in rows {
            let (place_id, count) = row?;
            event_counts.insert(place_id, count);
        }

        let mut stmt = self.conn.prepare(
            "SELECT id, parent_id, kind, name, latitude, longitude FROM place ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<f64>>(4)?,
                row.get::<_, Option<f64>>(5)?,
            ))
        })?;
        let mut places = Vec::new();
        for row in rows {
            let (id, parent_id, kind, name, latitude, longitude) = row?;
            places.push(PlaceSummary {
                id,
                parent_id,
                kind: PlaceKind::parse(&kind)?,
                name,
                other_names: other_names.remove(&id).unwrap_or_default(),
                latitude,
                longitude,
                event_count: event_counts.get(&id).copied().unwrap_or(0),
            });
        }
        Ok(places)
    }

    pub fn get_place(&self, id: i64) -> AppResult<Place> {
        let (parent_id, kind, name, latitude, longitude, note) = self
            .conn
            .query_row(
                "SELECT parent_id, kind, name, latitude, longitude, note FROM place WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get::<_, Option<i64>>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Option<f64>>(3)?,
                        row.get::<_, Option<f64>>(4)?,
                        row.get::<_, String>(5)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| place_missing(id))?;

        let mut other_names = Vec::new();
        let mut stmt = self.conn.prepare(
            "SELECT id, name, date, note FROM place_name WHERE place_id = ?1
             ORDER BY date_sort IS NULL, date_sort, id",
        )?;
        let rows = stmt.query_map([id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?;
        for row in rows {
            let (name_id, name, date, note) = row?;
            other_names.push(PlaceName {
                id: Some(name_id),
                name,
                date: date_from_column(date)?,
                note,
            });
        }

        let mut stmt = self.conn.prepare(
            "SELECT e.person_id, e.family_id, f.partner1_id, f.partner2_id,
                    e.kind, e.custom_kind, e.date, e.both_rites
             FROM event e LEFT JOIN family f ON f.id = e.family_id
             WHERE e.place_id = ?1
             ORDER BY e.date_sort IS NULL, e.date_sort, e.time IS NULL, e.time, e.id",
        )?;
        let rows = stmt.query_map([id], |row| {
            Ok((
                row.get::<_, Option<i64>>(0)?,
                row.get::<_, Option<i64>>(1)?,
                [row.get::<_, Option<i64>>(2)?, row.get::<_, Option<i64>>(3)?],
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, bool>(7)?,
            ))
        })?;
        let mut usage = Vec::new();
        for row in rows {
            let (person_id, family_id, partners, kind, custom_kind, date, both_rites) = row?;
            let people: Vec<i64> = match person_id {
                Some(person_id) => vec![person_id],
                None => partners.into_iter().flatten().collect(),
            };
            let names = people
                .into_iter()
                .map(|person| main_name(&self.conn, person))
                .collect::<AppResult<_>>()?;
            usage.push(PlaceUse {
                person_id,
                family_id,
                names,
                kind: EventKind::parse(&kind)?,
                custom_kind,
                both_rites,
                date: date_from_column(date)?,
            });
        }

        Ok(Place {
            id,
            data: PlaceData {
                kind: PlaceKind::parse(&kind)?,
                name,
                parent_id,
                latitude,
                longitude,
                other_names,
                note,
            },
            usage,
        })
    }

    /// The events at a place and at every place inside it, at any depth, by date
    /// (undated last).
    pub fn place_events(&self, id: i64) -> AppResult<Vec<PlaceEvent>> {
        if !place_exists(&self.conn, id)? {
            return Err(place_missing(id));
        }
        // UNION drops places already found, so a loop in broken data ends too.
        let mut stmt = self.conn.prepare(
            "WITH RECURSIVE inside (id) AS (
                 SELECT ?1
                 UNION
                 SELECT p.id FROM place p JOIN inside i ON p.parent_id = i.id
             )
             SELECT e.id, e.place_id, e.person_id, f.partner1_id, f.partner2_id,
                    e.kind, e.custom_kind, e.date, e.both_rites
             FROM inside i JOIN event e ON e.place_id = i.id
                  LEFT JOIN family f ON f.id = e.family_id
             ORDER BY e.date_sort IS NULL, e.date_sort, e.time IS NULL, e.time, e.id",
        )?;
        let rows = stmt.query_map([id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                [
                    row.get::<_, Option<i64>>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                ],
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, bool>(8)?,
            ))
        })?;
        // One person often has many events in a large place.
        let mut names: HashMap<i64, NameFields> = HashMap::new();
        let mut events = Vec::new();
        for row in rows {
            let (id, place_id, owners, kind, custom_kind, date, both_rites) = row?;
            let mut people = Vec::new();
            for person in owners.into_iter().flatten() {
                let name = match names.get(&person) {
                    Some(name) => name.clone(),
                    None => {
                        let name = main_name(&self.conn, person)?;
                        names.insert(person, name.clone());
                        name
                    }
                };
                people.push(PlaceEventPerson { id: person, name });
            }
            events.push(PlaceEvent {
                id,
                place_id,
                people,
                kind: EventKind::parse(&kind)?,
                custom_kind,
                both_rites,
                date: date_from_column(date)?,
            });
        }
        Ok(events)
    }

    /// Adds a place and returns the new id.
    pub fn create_place(&mut self, data: PlaceData) -> AppResult<i64> {
        let data = data.cleaned()?;
        let label = ChangeLabel::new(Action::AddPlace, data.name.clone());
        self.edit(label, |edit| {
            check_parent(edit.conn(), None, data.parent_id)?;
            let id = insert_place(edit, &place_values(&data))?;
            save_place_names(edit, id, &data.other_names)?;
            Ok(id)
        })
    }

    /// Saves the place form. A place cannot be moved into itself or into a place
    /// that lies in it.
    pub fn update_place(&mut self, id: i64, data: PlaceData) -> AppResult<()> {
        let data = data.cleaned()?;
        let label = ChangeLabel::new(Action::EditPlace, data.name.clone());
        self.edit(label, |edit| {
            if !place_exists(edit.conn(), id)? {
                return Err(place_missing(id));
            }
            check_parent(edit.conn(), Some(id), data.parent_id)?;
            edit.update("place", id, &place_values(&data))?;
            save_place_names(edit, id, &data.other_names)
        })
    }

    /// Deletes a place that no event uses and no other place lies in.
    pub fn delete_place(&mut self, id: i64) -> AppResult<()> {
        let name = self.get_place(id)?.data.name;
        self.edit(ChangeLabel::new(Action::DeletePlace, name), |edit| {
            let conn = edit.conn();
            let events: i64 = conn.query_row(
                "SELECT count(*) FROM event WHERE place_id = ?1",
                [id],
                |row| row.get(0),
            )?;
            let children: i64 = conn.query_row(
                "SELECT count(*) FROM place WHERE parent_id = ?1",
                [id],
                |row| row.get(0),
            )?;
            let media: i64 = conn.query_row(
                "SELECT count(*) FROM media WHERE place_id = ?1",
                [id],
                |row| row.get(0),
            )?;
            if events > 0 || children > 0 || media > 0 {
                return Err(AppError::new(
                    ErrorCode::RecordInUse,
                    format!(
                        "place {id} is used by {events} events, {media} media and {children} places"
                    ),
                ));
            }
            save_place_names(edit, id, &[])?;
            unlink_all(edit, MediaOwner::Place(id))?;
            forget_not_duplicates(edit, DuplicateKind::Place, id)?;
            edit.delete("place", id)
        })
    }
}

fn insert_place(edit: &mut Edit<'_>, values: &[(&'static str, Value)]) -> AppResult<i64> {
    let id = edit.insert("place", values)?;
    forget_not_duplicates(edit, DuplicateKind::Place, id)?;
    Ok(id)
}

fn place_values(data: &PlaceData) -> Vec<(&'static str, Value)> {
    vec![
        ("kind", data.kind.into()),
        ("name", Value::Text(data.name.clone())),
        ("parent_id", data.parent_id.into()),
        ("latitude", data.latitude.into()),
        ("longitude", data.longitude.into()),
        ("note", Value::Text(data.note.clone())),
    ]
}

fn save_place_names(edit: &mut Edit<'_>, place_id: i64, names: &[PlaceName]) -> AppResult<()> {
    let mut stmt = edit
        .conn()
        .prepare_cached("SELECT id FROM place_name WHERE place_id = ?1 ORDER BY id")?;
    let existing: Vec<i64> = stmt
        .query_map([place_id], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    drop(stmt);
    edit.sync(
        "place_name",
        &existing,
        names,
        |name| name.id,
        |_, name| {
            let [date, date_sort] = date_values(name.date.as_ref())?;
            Ok(vec![
                ("place_id", place_id.into()),
                ("name", Value::Text(name.name.clone())),
                ("date", date),
                ("date_sort", date_sort),
                ("note", Value::Text(name.note.clone())),
            ])
        },
    )?;
    Ok(())
}

/// Checks that `parent` exists and does not lie in `place` (or is `place` itself).
fn check_parent(conn: &Connection, place: Option<i64>, parent: Option<i64>) -> AppResult<()> {
    let mut current = parent;
    let mut steps = 0;
    while let Some(id) = current {
        if Some(id) == place {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "a place cannot lie in itself or in a place inside it",
            ));
        }
        current = conn
            .query_row("SELECT parent_id FROM place WHERE id = ?1", [id], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .optional()?
            .ok_or_else(|| place_missing(id))?;
        steps += 1;
        if steps > MAX_TITLE_PARTS * 50 {
            break;
        }
    }
    Ok(())
}

pub(super) fn place_exists(conn: &Connection, id: i64) -> AppResult<bool> {
    Ok(conn
        .query_row("SELECT 1 FROM place WHERE id = ?1", [id], |_| Ok(()))
        .optional()?
        .is_some())
}

fn place_missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("place {id} does not exist"),
    )
}

/// The full name of one place: "Баня, Пловдив, България".
pub(super) fn place_title(conn: &Connection, id: i64) -> AppResult<String> {
    let mut parts = Vec::new();
    let mut current = Some(id);
    while let Some(place) = current
        && parts.len() < MAX_TITLE_PARTS
    {
        let row: Option<(Option<i64>, String)> = conn
            .prepare_cached("SELECT parent_id, name FROM place WHERE id = ?1")?
            .query_row([place], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?;
        let Some((parent, name)) = row else { break };
        parts.push(name);
        current = parent;
    }
    Ok(parts.join(", "))
}

/// The full name of every place: "Баня, Пловдив, България".
pub(super) fn place_titles(conn: &Connection) -> AppResult<HashMap<i64, String>> {
    let mut stmt = conn.prepare("SELECT id, parent_id, name FROM place")?;
    let places: HashMap<i64, (Option<i64>, String)> = stmt
        .query_map([], |row| Ok((row.get(0)?, (row.get(1)?, row.get(2)?))))?
        .collect::<Result<_, _>>()?;
    let mut titles = HashMap::with_capacity(places.len());
    for &id in places.keys() {
        let mut parts = Vec::new();
        let mut current = Some(id);
        while let Some(place) = current
            && parts.len() < MAX_TITLE_PARTS
            && let Some((parent, name)) = places.get(&place)
        {
            parts.push(name.as_str());
            current = *parent;
        }
        titles.insert(id, parts.join(", "));
    }
    Ok(titles)
}

/// The type an abbreviation gives and the name without it:
/// "с. Баня" → (village, "Баня"); "Баня" → (other, "Баня").
pub fn split_kind(part: &str) -> (PlaceKind, &str) {
    let lower = part.to_lowercase();
    for &(prefix, kind) in KIND_PREFIXES {
        if lower.starts_with(prefix) {
            let skip = prefix.chars().count();
            let rest = part
                .char_indices()
                .nth(skip)
                .map_or("", |(index, _)| &part[index..])
                .trim();
            if !rest.is_empty() {
                return (kind, rest);
            }
        }
    }
    (PlaceKind::Other, part)
}

/// Finds or creates the place named by a comma-separated path, smallest place first
/// ("с. Баня, обл. Пловдив, България"). Each level is looked up by name (ignoring
/// case) inside the level above it; the missing levels are created.
pub(super) fn resolve_place(edit: &mut Edit<'_>, path: &str) -> AppResult<i64> {
    let parts: Vec<&str> = path
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if parts.is_empty() || parts.len() > MAX_PATH_PARTS {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            format!("a place path has 1 to {MAX_PATH_PARTS} parts: {path:?}"),
        ));
    }
    let mut parent: Option<i64> = None;
    for part in parts.into_iter().rev() {
        let (kind, name) = split_kind(part);
        let name = trimmed_text(name, MAX_FIELD_CHARS, "place name")?;
        let id = match find_child(edit.conn(), parent, &name)? {
            Some(id) => id,
            None => insert_place(
                edit,
                &[
                    ("parent_id", parent.into()),
                    ("kind", kind.into()),
                    ("name", Value::Text(name)),
                ],
            )?,
        };
        parent = Some(id);
    }
    // There was at least one part.
    Ok(parent.unwrap_or_default())
}

fn find_child(conn: &Connection, parent: Option<i64>, name: &str) -> AppResult<Option<i64>> {
    let wanted = name.to_lowercase();
    let mut stmt =
        conn.prepare_cached("SELECT id, name FROM place WHERE parent_id IS ?1 ORDER BY id")?;
    let rows = stmt.query_map([parent], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (id, name) = row?;
        if name.to_lowercase() == wanted {
            return Ok(Some(id));
        }
    }
    Ok(None)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, text, year};
    use crate::tree::events::{EventData, PlaceRef};
    use crate::tree::families::{ChildRelation, NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::tests::{new_tree, person};

    pub fn place(name: &str, kind: PlaceKind, parent_id: Option<i64>) -> PlaceData {
        PlaceData {
            kind,
            name: name.into(),
            parent_id,
            latitude: None,
            longitude: None,
            other_names: Vec::new(),
            note: String::new(),
        }
    }

    pub fn event_at(kind: EventKind, place: PlaceRef) -> EventData {
        EventData {
            place: Some(place),
            ..EventData::new(kind)
        }
    }

    fn resolve(tree: &mut TreeFile, path: &str) -> AppResult<i64> {
        tree.edit(ChangeLabel::new(Action::AddPlace, path), |edit| {
            resolve_place(edit, path)
        })
    }

    fn titles(tree: &TreeFile) -> Vec<String> {
        let mut titles: Vec<String> = place_titles(&tree.conn).unwrap().into_values().collect();
        titles.sort();
        titles
    }

    #[test]
    fn creates_reads_and_lists_a_place_with_old_names() {
        let (_dir, mut tree) = new_tree();
        let bulgaria = tree
            .create_place(place("България", PlaceKind::Country, None))
            .unwrap();
        let mut data = place(" Асеновград ", PlaceKind::Town, Some(bulgaria));
        data.latitude = Some(42.0167);
        data.longitude = Some(24.8667);
        data.other_names = vec![
            PlaceName {
                id: None,
                name: "Станимака".into(),
                date: Some(date(DateKind::Before, year(1934))),
                note: "преименуван 1934".into(),
            },
            PlaceName {
                id: None,
                name: "  ".into(),
                date: None,
                note: String::new(),
            },
        ];
        let id = tree.create_place(data).unwrap();

        let saved = tree.get_place(id).unwrap();
        assert_eq!(saved.data.name, "Асеновград");
        assert_eq!(saved.data.parent_id, Some(bulgaria));
        assert_eq!(saved.data.latitude, Some(42.0167));
        assert_eq!(saved.data.other_names.len(), 1, "the empty name is dropped");
        assert_eq!(saved.data.other_names[0].name, "Станимака");
        assert!(saved.data.other_names[0].id.is_some());
        assert!(saved.usage.is_empty());

        let list = tree.list_places().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].other_names, vec!["Станимака".to_string()]);
        assert_eq!(titles(&tree), vec!["Асеновград, България", "България"]);
        assert_eq!(tree.history_state().undo.unwrap().action, Action::AddPlace);
    }

    #[test]
    fn refuses_a_place_without_a_name_or_with_bad_coordinates() {
        let (_dir, mut tree) = new_tree();
        let code = |tree: &mut TreeFile, data| tree.create_place(data).unwrap_err().code;
        assert_eq!(
            code(&mut tree, place("  ", PlaceKind::Village, None)),
            ErrorCode::InvalidInput
        );
        let mut far = place("Север", PlaceKind::Other, None);
        far.latitude = Some(90.5);
        assert_eq!(code(&mut tree, far), ErrorCode::InvalidInput);
        let mut far = place("Изток", PlaceKind::Other, None);
        far.longitude = Some(-181.0);
        assert_eq!(code(&mut tree, far), ErrorCode::InvalidInput);
        assert_eq!(
            code(&mut tree, place("Баня", PlaceKind::Village, Some(99))),
            ErrorCode::RecordNotFound
        );
        assert!(tree.list_places().unwrap().is_empty());
    }

    #[test]
    fn a_place_cannot_move_into_itself_or_below_itself() {
        let (_dir, mut tree) = new_tree();
        let country = tree
            .create_place(place("България", PlaceKind::Country, None))
            .unwrap();
        let province = tree
            .create_place(place("Пловдив", PlaceKind::Province, Some(country)))
            .unwrap();
        let village = tree
            .create_place(place("Баня", PlaceKind::Village, Some(province)))
            .unwrap();

        for parent in [country, village] {
            let error = tree
                .update_place(country, place("България", PlaceKind::Country, Some(parent)))
                .unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidInput);
        }
        // Moving the village straight under the country is fine.
        tree.update_place(village, place("Баня", PlaceKind::Village, Some(country)))
            .unwrap();
        assert_eq!(
            tree.get_place(village).unwrap().data.parent_id,
            Some(country)
        );
    }

    #[test]
    fn updates_old_names_and_can_undo_it() {
        let (_dir, mut tree) = new_tree();
        let mut data = place("Асеновград", PlaceKind::Town, None);
        data.other_names = vec![PlaceName {
            id: None,
            name: "Станимака".into(),
            date: None,
            note: String::new(),
        }];
        let id = tree.create_place(data).unwrap();
        let before = tree.get_place(id).unwrap();

        let mut changed = before.data.clone();
        changed.kind = PlaceKind::Municipality;
        changed.other_names[0].date = Some(text("до 1934"));
        changed.other_names.push(PlaceName {
            id: None,
            name: "Stanimaka".into(),
            date: None,
            note: "на латиница".into(),
        });
        tree.update_place(id, changed).unwrap();
        let after = tree.get_place(id).unwrap();
        assert_eq!(after.data.kind, PlaceKind::Municipality);
        assert_eq!(after.data.other_names.len(), 2);
        assert_eq!(after.data.other_names[0].id, before.data.other_names[0].id);

        tree.undo().unwrap();
        assert_eq!(tree.get_place(id).unwrap(), before);
        tree.redo().unwrap();
        assert_eq!(tree.get_place(id).unwrap(), after);
    }

    #[test]
    fn deletes_only_unused_places_and_the_delete_can_be_undone() {
        let (_dir, mut tree) = new_tree();
        let country = tree
            .create_place(place("България", PlaceKind::Country, None))
            .unwrap();
        let mut town = place("Асеновград", PlaceKind::Town, Some(country));
        town.other_names = vec![PlaceName {
            id: None,
            name: "Станимака".into(),
            date: None,
            note: String::new(),
        }];
        let town = tree.create_place(town).unwrap();
        let mut ivan = person("Иван", "Петров");
        ivan.events = vec![event_at(EventKind::Birth, PlaceRef::Id(town))];
        let ivan = tree.create_person(ivan).unwrap();

        let in_use = |tree: &mut TreeFile, id| tree.delete_place(id).unwrap_err().code;
        assert_eq!(
            in_use(&mut tree, country),
            ErrorCode::RecordInUse,
            "has a place in it"
        );
        assert_eq!(
            in_use(&mut tree, town),
            ErrorCode::RecordInUse,
            "used by an event"
        );

        let mut no_events = tree.get_person(ivan).unwrap().data;
        no_events.events.clear();
        tree.update_person(ivan, no_events).unwrap();
        let before = tree.get_place(town).unwrap();
        tree.delete_place(town).unwrap();
        assert_eq!(tree.list_places().unwrap().len(), 1);
        assert_eq!(
            tree.history_state().undo.unwrap().action,
            Action::DeletePlace
        );

        tree.undo().unwrap();
        assert_eq!(tree.get_place(town).unwrap(), before);
        assert_eq!(
            tree.delete_place(77).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }

    #[test]
    fn a_typed_path_creates_the_missing_levels_with_their_types() {
        let (_dir, mut tree) = new_tree();
        let banya = resolve(&mut tree, "с. Баня, обл. Пловдив, България").unwrap();
        let place = tree.get_place(banya).unwrap();
        assert_eq!(place.data.name, "Баня");
        assert_eq!(place.data.kind, PlaceKind::Village);

        let list = tree.list_places().unwrap();
        let kinds: Vec<(&str, PlaceKind)> =
            list.iter().map(|p| (p.name.as_str(), p.kind)).collect();
        assert_eq!(
            kinds,
            vec![
                ("България", PlaceKind::Other),
                ("Пловдив", PlaceKind::Province),
                ("Баня", PlaceKind::Village),
            ]
        );
        assert!(titles(&tree).contains(&"Баня, Пловдив, България".to_string()));
    }

    #[test]
    fn a_typed_path_reuses_existing_places_ignoring_case() {
        let (_dir, mut tree) = new_tree();
        let banya = resolve(&mut tree, "с. Баня, обл. Пловдив, България").unwrap();
        assert_eq!(
            resolve(&mut tree, "Баня, Пловдив, България").unwrap(),
            banya
        );
        assert_eq!(
            resolve(&mut tree, "  БАНЯ ,пловдив,  българия ").unwrap(),
            banya
        );

        // Same name in another province: a different place.
        let other = resolve(&mut tree, "с. Баня, обл. Бургас, България").unwrap();
        assert_ne!(other, banya);
        assert_eq!(tree.list_places().unwrap().len(), 5);
        // Nothing new was created by the lookups, so they left no undo steps.
        tree.undo().unwrap();
        assert_eq!(tree.list_places().unwrap().len(), 3);
    }

    #[test]
    fn refuses_empty_and_too_deep_paths() {
        let (_dir, mut tree) = new_tree();
        assert_eq!(
            resolve(&mut tree, " , ,").unwrap_err().code,
            ErrorCode::InvalidInput
        );
        let deep = ["x"; MAX_PATH_PARTS + 1].join(", ");
        assert_eq!(
            resolve(&mut tree, &deep).unwrap_err().code,
            ErrorCode::InvalidInput
        );
        assert!(tree.list_places().unwrap().is_empty());
    }

    #[test]
    fn abbreviations_give_the_type() {
        assert_eq!(split_kind("с. Баня"), (PlaceKind::Village, "Баня"));
        assert_eq!(split_kind("с.Баня"), (PlaceKind::Village, "Баня"));
        assert_eq!(split_kind("Гр. Банско"), (PlaceKind::Town, "Банско"));
        assert_eq!(split_kind("мах. Горна"), (PlaceKind::Hamlet, "Горна"));
        assert_eq!(
            split_kind("общ. Карлово"),
            (PlaceKind::Municipality, "Карлово")
        );
        assert_eq!(
            split_kind("окол. Карлово"),
            (PlaceKind::District, "Карлово")
        );
        assert_eq!(split_kind("обл. Пловдив"), (PlaceKind::Province, "Пловдив"));
        assert_eq!(split_kind("село Баня"), (PlaceKind::Village, "Баня"));
        assert_eq!(split_kind("Градец"), (PlaceKind::Other, "Градец"));
        assert_eq!(split_kind("Св. Влас"), (PlaceKind::Other, "Св. Влас"));
        assert_eq!(split_kind("с."), (PlaceKind::Other, "с."));
    }

    #[test]
    fn shows_which_events_use_a_place() {
        let (_dir, mut tree) = new_tree();
        let mut ivan = person("Иван", "Петров");
        let mut birth = event_at(EventKind::Birth, PlaceRef::New("с. Баня, България".into()));
        birth.date = Some(date(DateKind::Plain, year(1890)));
        ivan.events = vec![birth];
        tree.create_person(ivan).unwrap();
        let banya = tree
            .list_places()
            .unwrap()
            .into_iter()
            .find(|p| p.name == "Баня")
            .unwrap();
        assert_eq!(banya.event_count, 1);

        let usage = tree.get_place(banya.id).unwrap().usage;
        assert_eq!(usage.len(), 1);
        assert_eq!(usage[0].names[0].given, "Иван");
        assert_eq!(usage[0].kind, EventKind::Birth);
        assert_eq!(usage[0].date, Some(date(DateKind::Plain, year(1890))));
    }

    #[test]
    fn lists_the_events_of_a_place_and_of_the_places_inside_it() {
        let (_dir, mut tree) = new_tree();
        let mut add = |name: &str, parent| {
            tree.create_place(place(name, PlaceKind::Other, parent))
                .unwrap()
        };
        let country = add("България", None);
        let town = add("София", Some(country));
        let church = add("Света Неделя", Some(town));
        let elsewhere = add("Гърция", None);
        let at = |kind, place, in_year: Option<i32>| EventData {
            date: in_year.map(|value| date(DateKind::Plain, year(value))),
            ..event_at(kind, PlaceRef::Id(place))
        };

        let mut ivan = person("Иван", "Петров");
        ivan.events = vec![
            at(EventKind::Residence, town, None),
            at(EventKind::Death, elsewhere, Some(1960)),
            at(EventKind::Birth, town, Some(1890)),
        ];
        let ivan = tree.create_person(ivan).unwrap();
        let maria = tree
            .add_relative(
                ivan,
                NewRelative {
                    kind: RelativeKind::Partner,
                    person: RelativeRef::New(Box::new(person("Мария", "Петрова"))),
                    family_id: None,
                    relation: ChildRelation::Biological,
                },
            )
            .unwrap();
        let mut wedding = at(EventKind::CivilMarriage, church, Some(1915));
        wedding.both_rites = true;
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let mut couple = tree.get_family(family).unwrap().data;
        couple.events = vec![wedding];
        tree.update_family(family, couple).unwrap();

        let events = tree.place_events(country).unwrap();
        let rows: Vec<_> = events
            .iter()
            .map(|event| {
                let people: Vec<i64> = event.people.iter().map(|person| person.id).collect();
                (event.kind, event.place_id, people, event.both_rites)
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                (EventKind::Birth, town, vec![ivan], false),
                (EventKind::CivilMarriage, church, vec![ivan, maria], true),
                (EventKind::Residence, town, vec![ivan], false),
            ],
            "by date, the undated last, nothing from other places"
        );
        assert_eq!(events[1].people[1].name.given, "Мария");
        assert_eq!(tree.place_events(town).unwrap(), events);
        assert_eq!(tree.place_events(church).unwrap(), events[1..2]);
        assert_eq!(
            tree.place_events(99).unwrap_err().code,
            ErrorCode::RecordNotFound
        );

        // A loop in broken data does not hang the view.
        tree.conn
            .execute(
                "UPDATE place SET parent_id = ?1 WHERE id = ?2",
                [church, country],
            )
            .unwrap();
        assert_eq!(tree.place_events(town).unwrap(), events);
    }

    #[test]
    fn reads_the_json_the_ui_sends() {
        let data: PlaceData = serde_json::from_str(
            r#"{"kind":"village","name":"Баня","parentId":3,"latitude":42.5,"longitude":null,
                "otherNames":[{"id":null,"name":"Баня-Карлово","date":null,"note":""}]}"#,
        )
        .unwrap();
        assert_eq!(data.kind, PlaceKind::Village);
        assert_eq!(data.parent_id, Some(3));
        assert_eq!(data.latitude, Some(42.5));
        assert_eq!(data.other_names[0].name, "Баня-Карлово");
    }
}
