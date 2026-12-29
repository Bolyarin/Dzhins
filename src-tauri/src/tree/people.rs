//! People, their names and events (spec 5.1–5.3).
//!
//! Every person has one main name and any number of other names (birth, married, …).
//! All changes go through the undo history (`history.rs`).

use super::associations::remove_associations;
use super::checks::forget_dismissed;
use super::clans::{keep_clans, remove_person_clans};
use super::connections::{ConnectionMark, connection_marks};
use super::dates::{self, DateValue, date_from_column, date_values};
use super::duplicates::{DuplicateKind, forget_not_duplicates};
use super::events::{EventData, EventKind, EventOwner, owner_events, save_events};
use super::families::{PersonBrief, remove_person_from_families};
use super::history::{Action, ChangeLabel, Edit, removed};
use super::labels::{all_person_labels, person_labels, remove_person_labels};
use super::media::{MediaOwner, ProfilePhoto, profile_photos, unlink_all};
use super::places::{place_title, place_titles};
use super::sources::{
    CitationData, CitationOwner, cleaned_citations, cleaned_note, owner_citations, save_citations,
};
use super::tasks::{TaskLink, forget_in_tasks};
use super::{TreeFile, now_millis};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Longest value of a name field, in characters.
pub const MAX_FIELD_CHARS: usize = 200;

text_enum!(Sex {
    Male = "male",
    Female = "female",
    Other = "other",
    Unknown = "unknown",
});

text_enum!(
    /// Set by hand, or `Auto` to work it out from the events.
    LivingStatus {
        Auto = "auto",
        Living = "living",
        Deceased = "deceased",
    }
);

text_enum!(
    /// The type of an additional name. (The main name is stored with kind `main`.)
    OtherNameKind {
        Birth = "birth",
        Married = "married",
        Adopted = "adopted",
        Latin = "latin",
        Alias = "alias",
        Religious = "religious",
        Other = "other",
    }
);

pub(super) const MAIN_KIND: &str = "main";

/// The parts of a name. Any of them may be empty.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NameFields {
    pub prefix: String,
    pub given: String,
    pub patronymic: String,
    pub surname: String,
    pub birth_surname: String,
    pub nickname: String,
    pub suffix: String,
}

pub(super) const NAME_COLUMNS: [&str; 7] = [
    "prefix",
    "given",
    "patronymic",
    "surname",
    "birth_surname",
    "nickname",
    "suffix",
];

impl NameFields {
    fn parts(&self) -> [&String; 7] {
        [
            &self.prefix,
            &self.given,
            &self.patronymic,
            &self.surname,
            &self.birth_surname,
            &self.nickname,
            &self.suffix,
        ]
    }

    fn parts_mut(&mut self) -> [&mut String; 7] {
        [
            &mut self.prefix,
            &mut self.given,
            &mut self.patronymic,
            &mut self.surname,
            &mut self.birth_surname,
            &mut self.nickname,
            &mut self.suffix,
        ]
    }

    pub fn is_empty(&self) -> bool {
        self.parts().iter().all(|part| part.is_empty())
    }

    /// "Иван Петров" — used in the undo/redo labels.
    pub fn short(&self) -> String {
        [&self.given, &self.surname]
            .into_iter()
            .filter(|part| !part.is_empty())
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// Trims every part and checks its length.
    fn cleaned(mut self) -> AppResult<Self> {
        for part in self.parts_mut() {
            let trimmed = part.trim();
            if trimmed.chars().count() > MAX_FIELD_CHARS {
                return Err(AppError::new(
                    ErrorCode::InvalidInput,
                    format!("a name part is longer than {MAX_FIELD_CHARS} characters"),
                ));
            }
            *part = trimmed.to_string();
        }
        Ok(self)
    }

    fn values(&self) -> Vec<(&'static str, Value)> {
        NAME_COLUMNS
            .into_iter()
            .zip(self.parts())
            .map(|(column, part)| (column, Value::Text(part.clone())))
            .collect()
    }

    /// Reads the seven name columns starting at column `first`.
    pub(super) fn from_row(row: &rusqlite::Row<'_>, first: usize) -> rusqlite::Result<Self> {
        let mut name = Self::default();
        for (offset, part) in name.parts_mut().into_iter().enumerate() {
            *part = row.get(first + offset)?;
        }
        Ok(name)
    }
}

/// An additional name. `id` is None for a name that is not saved yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherName {
    #[serde(default)]
    pub id: Option<i64>,
    pub kind: OtherNameKind,
    pub name: NameFields,
    /// When the name was used, e.g. "от 1912".
    #[serde(default)]
    pub date: Option<DateValue>,
    /// The sources of this name.
    #[serde(default)]
    pub citations: Vec<CitationData>,
}

/// Everything about a person that the edit form changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonData {
    pub sex: Sex,
    pub living: LivingStatus,
    pub name: NameFields,
    #[serde(default)]
    pub other_names: Vec<OtherName>,
    #[serde(default)]
    pub events: Vec<EventData>,
    /// A formatted note (HTML; "" for none).
    #[serde(default)]
    pub note: String,
    /// Sources of the person as a whole.
    #[serde(default)]
    pub citations: Vec<CitationData>,
    /// Sources of the main name.
    #[serde(default)]
    pub name_citations: Vec<CitationData>,
}

impl PersonData {
    /// Trims the names and texts, checks their length and the dates, and drops
    /// additional names that are empty.
    pub(super) fn cleaned(self) -> AppResult<Self> {
        let mut other_names = Vec::with_capacity(self.other_names.len());
        for other in self.other_names {
            let name = other.name.cleaned()?;
            if !name.is_empty() {
                let date = other.date.map(DateValue::cleaned).transpose()?.flatten();
                other_names.push(OtherName {
                    name,
                    date,
                    citations: cleaned_citations(other.citations)?,
                    ..other
                });
            }
        }
        let events = self
            .events
            .into_iter()
            .map(EventData::cleaned)
            .collect::<AppResult<_>>()?;
        Ok(Self {
            name: self.name.cleaned()?,
            other_names,
            events,
            note: cleaned_note(&self.note)?,
            citations: cleaned_citations(self.citations)?,
            name_citations: cleaned_citations(self.name_citations)?,
            ..self
        })
    }
}

/// A person as the edit form gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: i64,
    #[serde(flatten)]
    pub data: PersonData,
    pub updated_at: i64,
    /// Changed through `set_profile_photo`, not through the form.
    pub photo: Option<ProfilePhoto>,
    /// Label ids (spec 5.12), changed through `set_person_labels`.
    pub labels: Vec<i64>,
    /// Worked out from the families of the whole file (spec 6.3).
    pub connection: Option<ConnectionMark>,
}

/// The date and place of a birth or a death, for the people list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventSummary {
    pub date: Option<DateValue>,
    pub sort_day: Option<i64>,
    /// "HH:MM" of an exact date.
    pub time: Option<String>,
    /// When a birth was registered, if not at once. For the briefs; the list does not show it.
    #[serde(skip)]
    pub registered: Option<DateValue>,
    /// The full name of the place ("Баня, Пловдив, България"); "" without a place.
    pub place: String,
}

/// A row of the people list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonSummary {
    pub id: i64,
    pub sex: Sex,
    pub deceased: bool,
    pub name: NameFields,
    pub other_names: Vec<NameFields>,
    /// The first birth and the first death (by date), if there are any.
    pub birth: Option<EventSummary>,
    pub death: Option<EventSummary>,
    pub updated_at: i64,
    /// Label ids (spec 5.12).
    pub labels: Vec<i64>,
    /// Not connected to the main tree (spec 6.3).
    pub connection: Option<ConnectionMark>,
}

/// What the birth and death events of a person tell (see `list_people`).
#[derive(Default)]
struct LifeEvents {
    birth: Option<EventSummary>,
    death: Option<EventSummary>,
    /// There is a death or a burial.
    died: bool,
    /// The earliest dated birth or baptism.
    born_on: Option<i64>,
}

/// The birth and death of one person and whether they count as deceased.
pub(super) fn life_of(
    conn: &Connection,
    id: i64,
    living: LivingStatus,
) -> AppResult<(Option<EventSummary>, Option<EventSummary>, bool)> {
    let life = life_events(conn, Some(id))?.remove(&id).unwrap_or_default();
    let deceased = is_deceased(living, &life, dates::lifespan_cutoff(dates::today()));
    Ok((life.birth, life.death, deceased))
}

/// Whether a person counts as deceased (spec 5.1): set by hand, or a death or burial,
/// or born (or baptised) more than 110 years ago.
fn is_deceased(living: LivingStatus, life: &LifeEvents, cutoff: i64) -> bool {
    match living {
        LivingStatus::Living => false,
        LivingStatus::Deceased => true,
        LivingStatus::Auto => life.died || life.born_on.is_some_and(|day| day < cutoff),
    }
}

/// The birth, baptism, death and burial events of everybody (read once for the list),
/// or of one person.
fn life_events(conn: &Connection, person: Option<i64>) -> AppResult<HashMap<i64, LifeEvents>> {
    let titles = match person {
        None => place_titles(conn)?,
        Some(_) => HashMap::new(),
    };
    let title = |id: i64| -> AppResult<String> {
        match person {
            None => Ok(titles.get(&id).cloned().unwrap_or_default()),
            Some(_) => place_title(conn, id),
        }
    };
    // Two statements: with `?1 IS NULL OR person_id = ?1` the index on person_id is not
    // used, and every brief of one person would read all the events (whole tree, 6.13).
    let mut stmt = match person {
        None => conn.prepare_cached(
            "SELECT person_id, kind, date, date_sort, place_id, time, registered FROM event
             WHERE person_id IS NOT NULL AND kind IN ('birth', 'baptism', 'death', 'burial')
             ORDER BY person_id, date_sort IS NULL, date_sort, time IS NULL, time, id",
        )?,
        Some(_) => conn.prepare_cached(
            "SELECT person_id, kind, date, date_sort, place_id, time, registered FROM event
             WHERE person_id = ?1 AND kind IN ('birth', 'baptism', 'death', 'burial')
             ORDER BY date_sort IS NULL, date_sort, time IS NULL, time, id",
        )?,
    };
    let params: Vec<i64> = person.into_iter().collect();
    let rows = stmt.query_map(rusqlite::params_from_iter(params), |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<i64>>(3)?,
            row.get::<_, Option<i64>>(4)?,
            row.get::<_, Option<String>>(5)?,
            row.get::<_, Option<String>>(6)?,
        ))
    })?;
    let mut people: HashMap<i64, LifeEvents> = HashMap::new();
    for row in rows {
        let (person_id, kind, date, sort_day, place_id, time, registered) = row?;
        let life = people.entry(person_id).or_default();
        let kind = EventKind::parse(&kind)?;
        let summary = |date, time, registered| -> AppResult<EventSummary> {
            Ok(EventSummary {
                date: date_from_column(date)?,
                sort_day,
                time,
                registered: date_from_column(registered)?,
                place: place_id.map(title).transpose()?.unwrap_or_default(),
            })
        };
        match kind {
            EventKind::Birth | EventKind::Baptism => {
                if life.born_on.is_none() {
                    life.born_on = sort_day;
                }
                if kind == EventKind::Birth && life.birth.is_none() {
                    life.birth = Some(summary(date, time, registered)?);
                }
            }
            _ => {
                life.died = true;
                if kind == EventKind::Death && life.death.is_none() {
                    life.death = Some(summary(date, time, registered)?);
                }
            }
        }
    }
    Ok(people)
}

/// A person as `for_everybody` reads them.
struct EverybodyRow {
    id: i64,
    sex: Sex,
    living: LivingStatus,
    updated_at: i64,
    name: NameFields,
}

/// Calls `visit` for everybody in the file, by id, with their main name.
fn for_everybody(
    conn: &Connection,
    mut visit: impl FnMut(EverybodyRow) -> AppResult<()>,
) -> AppResult<()> {
    // LEFT JOIN, so a person whose main name is missing (which should not happen)
    // still shows up instead of hiding in the file.
    let name_columns: Vec<String> = NAME_COLUMNS
        .iter()
        .map(|column| format!("coalesce(n.{column}, '')"))
        .collect();
    let mut stmt = conn.prepare(&format!(
        "SELECT p.id, p.sex, p.living, p.updated_at, {}
         FROM person p LEFT JOIN person_name n ON n.person_id = p.id AND n.kind = '{MAIN_KIND}'
         ORDER BY p.id",
        name_columns.join(", ")
    ))?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
            NameFields::from_row(row, 4)?,
        ))
    })?;
    for row in rows {
        let (id, sex, living, updated_at, name) = row?;
        visit(EverybodyRow {
            id,
            sex: Sex::parse(&sex)?,
            living: LivingStatus::parse(&living)?,
            updated_at,
            name,
        })?;
    }
    Ok(())
}

/// The brief of everybody in the file, read at once: for the whole tree of a big file
/// (spec 6.13), where one person at a time would be slow.
pub(super) fn all_briefs(conn: &Connection) -> AppResult<HashMap<i64, PersonBrief>> {
    let mut life_events = life_events(conn, None)?;
    let mut photos = profile_photos(conn)?;
    let cutoff = dates::lifespan_cutoff(dates::today());
    let mut briefs = HashMap::new();
    for_everybody(conn, |row| {
        let id = row.id;
        let life = life_events.remove(&id).unwrap_or_default();
        let deceased = is_deceased(row.living, &life, cutoff);
        briefs.insert(
            id,
            PersonBrief {
                id,
                sex: row.sex,
                name: row.name,
                birth_place: life
                    .birth
                    .as_ref()
                    .map(|b| b.place.clone())
                    .unwrap_or_default(),
                birth_time: life.birth.as_ref().and_then(|b| b.time.clone()),
                birth_registered: life.birth.as_ref().and_then(|b| b.registered.clone()),
                birth: life.birth.and_then(|b| b.date),
                death: life.death.and_then(|d| d.date),
                deceased,
                photo: photos.remove(&id),
            },
        );
        Ok(())
    })?;
    Ok(briefs)
}

/// The note for the whole tree (spec 5.11).
pub(super) fn tree_note(conn: &Connection) -> AppResult<String> {
    Ok(conn
        .query_row("SELECT note FROM tree_setting WHERE id = 1", [], |row| {
            row.get(0)
        })
        .optional()?
        .unwrap_or_default())
}

/// The person the family view starts from (spec 5.11).
pub(super) fn main_person(conn: &Connection) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row(
            "SELECT main_person_id FROM tree_setting WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?
        .flatten())
}

impl TreeFile {
    /// The person the family view starts from, if one is chosen.
    pub fn main_person(&self) -> AppResult<Option<i64>> {
        main_person(&self.conn)
    }

    /// Chooses the person the family view starts from (None: nobody).
    pub fn set_main_person(&mut self, person: Option<i64>) -> AppResult<()> {
        let subject = match person {
            Some(id) => main_name(&self.conn, id)?.short(),
            None => String::new(),
        };
        self.edit(ChangeLabel::new(Action::SetMainPerson, subject), |edit| {
            if let Some(id) = person
                && !person_exists(edit.conn(), id)?
            {
                return Err(person_missing(id));
            }
            edit.update("tree_setting", 1, &[("main_person_id", person.into())])
        })
    }

    /// The note for the whole tree, which is also its description (spec 5.11).
    pub fn tree_note(&self) -> AppResult<String> {
        tree_note(&self.conn)
    }

    pub fn set_tree_note(&mut self, note: &str) -> AppResult<()> {
        let note = super::sources::cleaned_note(note)?;
        if note == self.tree_note()? {
            return Ok(());
        }
        self.edit(ChangeLabel::new(Action::EditTreeNote, ""), |edit| {
            edit.update("tree_setting", 1, &[("note", note.into())])
        })
    }

    pub fn list_people(&self) -> AppResult<Vec<PersonSummary>> {
        let mut life_events = life_events(&self.conn, None)?;
        let cutoff = dates::lifespan_cutoff(dates::today());
        let mut other_names: HashMap<i64, Vec<NameFields>> = HashMap::new();
        let mut stmt = self.conn.prepare(&format!(
            "SELECT person_id, {} FROM person_name WHERE kind <> '{MAIN_KIND}' ORDER BY person_id, id",
            NAME_COLUMNS.join(", ")
        ))?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, NameFields::from_row(row, 1)?)))?;
        for row in rows {
            let (person_id, name) = row?;
            other_names.entry(person_id).or_default().push(name);
        }

        let mut labels = all_person_labels(&self.conn)?;
        let marks = connection_marks(&self.conn)?;
        let mut people = Vec::new();
        for_everybody(&self.conn, |row| {
            let life = life_events.remove(&row.id).unwrap_or_default();
            people.push(PersonSummary {
                id: row.id,
                sex: row.sex,
                deceased: is_deceased(row.living, &life, cutoff),
                name: row.name,
                other_names: other_names.remove(&row.id).unwrap_or_default(),
                birth: life.birth,
                death: life.death,
                updated_at: row.updated_at,
                labels: labels.remove(&row.id).unwrap_or_default(),
                connection: marks.get(&row.id).copied(),
            });
            Ok(())
        })?;
        Ok(people)
    }

    pub fn get_person(&self, id: i64) -> AppResult<Person> {
        let (sex, living, updated_at, note) = self
            .conn
            .query_row(
                "SELECT sex, living, updated_at, note FROM person WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| person_missing(id))?;

        let mut name = NameFields::default();
        let mut name_citations = Vec::new();
        let mut other_names = Vec::new();
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, kind, date, {} FROM person_name WHERE person_id = ?1 ORDER BY id",
            NAME_COLUMNS.join(", ")
        ))?;
        let rows = stmt.query_map([id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                NameFields::from_row(row, 3)?,
            ))
        })?;
        for row in rows {
            let (name_id, kind, date, fields) = row?;
            let citations = owner_citations(&self.conn, CitationOwner::Name(name_id))?;
            if kind == MAIN_KIND {
                name = fields;
                name_citations = citations;
            } else {
                other_names.push(OtherName {
                    id: Some(name_id),
                    kind: OtherNameKind::parse(&kind)?,
                    name: fields,
                    date: date_from_column(date)?,
                    citations,
                });
            }
        }

        Ok(Person {
            id,
            data: PersonData {
                sex: Sex::parse(&sex)?,
                living: LivingStatus::parse(&living)?,
                name,
                other_names,
                events: owner_events(&self.conn, EventOwner::Person(id))?,
                note,
                citations: owner_citations(&self.conn, CitationOwner::Person(id))?,
                name_citations,
            },
            updated_at,
            photo: self.profile_photo(id)?,
            labels: person_labels(&self.conn, id)?,
            connection: connection_marks(&self.conn)?.remove(&id),
        })
    }

    /// Adds a person and returns the new id.
    pub fn create_person(&mut self, data: PersonData) -> AppResult<i64> {
        let data = data.cleaned()?;
        let label = ChangeLabel::new(Action::AddPerson, data.name.short());
        self.edit(label, |edit| insert_person(edit, &data, now()))
    }

    /// Saves the edit form. Additional names and events without an id are added, the
    /// ones missing from `data` are deleted.
    pub fn update_person(&mut self, id: i64, data: PersonData) -> AppResult<()> {
        let data = data.cleaned()?;
        let label = ChangeLabel::new(Action::EditPerson, data.name.short());
        self.edit(label, |edit| {
            if !person_exists(edit.conn(), id)? {
                return Err(person_missing(id));
            }
            edit.update(
                "person",
                id,
                &[
                    ("sex", data.sex.into()),
                    ("living", data.living.into()),
                    ("note", Value::Text(data.note.clone())),
                ],
            )?;

            let mut main_id = None;
            let mut old_other_ids = Vec::new();
            for (name_id, kind) in name_ids(edit.conn(), id)? {
                if kind == MAIN_KIND {
                    main_id = Some(name_id);
                } else {
                    old_other_ids.push(name_id);
                }
            }
            let main_id = match main_id {
                Some(main_id) => {
                    edit.update("person_name", main_id, &data.name.values())?;
                    main_id
                }
                None => insert_name(edit, id, MAIN_KIND, &data.name, None)?,
            };
            save_citations(edit, CitationOwner::Name(main_id), &data.name_citations)?;
            for name_id in removed(&old_other_ids, &data.other_names, |other| other.id) {
                save_citations(edit, CitationOwner::Name(name_id), &[])?;
            }
            let other_ids = edit.sync(
                "person_name",
                &old_other_ids,
                &data.other_names,
                |other| other.id,
                |_, other| other_name_values(id, other),
            )?;
            for (other, name_id) in data.other_names.iter().zip(other_ids) {
                save_citations(edit, CitationOwner::Name(name_id), &other.citations)?;
            }
            save_citations(edit, CitationOwner::Person(id), &data.citations)?;
            save_events(edit, EventOwner::Person(id), &data.events)?;

            if edit.has_changes() {
                edit.update("person", id, &[("updated_at", now().into())])?;
            }
            Ok(())
        })
    }

    pub fn delete_person(&mut self, id: i64) -> AppResult<()> {
        let subject = self.get_person(id)?.data.name.short();
        self.edit(ChangeLabel::new(Action::DeletePerson, subject), |edit| {
            delete_person_rows(edit, id)?;
            Ok(())
        })
    }

    /// How many people would lose a clan if this one is deleted and the children did not
    /// get it by hand (spec 5.13). Changes nothing.
    pub fn preview_delete_person(&mut self, id: i64) -> AppResult<usize> {
        if !person_exists(&self.conn, id)? {
            return Err(person_missing(id));
        }
        delete_person_rows(&mut Edit::untracked(&mut self.conn)?, id)
    }
}

/// Deletes a person with everything of theirs; the children keep their clans. Returns
/// how many people would have lost one.
fn delete_person_rows(edit: &mut Edit<'_>, id: i64) -> AppResult<usize> {
    let ((), count) = keep_clans(edit, Some(id), |edit| {
        remove_person_from_families(edit, id)?;
        remove_associations(edit, id)?;
        remove_person_labels(edit, id)?;
        remove_person_clans(edit, id)?;
        forget_in_tasks(edit, TaskLink::Person, id)?;
        forget_dismissed(edit, id)?;
        forget_not_duplicates(edit, DuplicateKind::Person, id)?;
        save_events(edit, EventOwner::Person(id), &[])?;
        save_citations(edit, CitationOwner::Person(id), &[])?;
        unlink_all(edit, MediaOwner::Person(id))?;
        if main_person(edit.conn())? == Some(id) {
            edit.update("tree_setting", 1, &[("main_person_id", Value::Null)])?;
        }
        for (name_id, _) in name_ids(edit.conn(), id)? {
            save_citations(edit, CitationOwner::Name(name_id), &[])?;
            edit.delete("person_name", name_id)?;
        }
        edit.delete("person", id)
    })?;
    Ok(count)
}

/// Inserts a (cleaned) person with all names and returns the id.
pub(super) fn insert_person(edit: &mut Edit<'_>, data: &PersonData, now: i64) -> AppResult<i64> {
    let id = edit.insert(
        "person",
        &[
            ("sex", data.sex.into()),
            ("living", data.living.into()),
            ("note", Value::Text(data.note.clone())),
            ("created_at", now.into()),
            ("updated_at", now.into()),
        ],
    )?;
    forget_not_duplicates(edit, DuplicateKind::Person, id)?;
    let main_id = insert_name(edit, id, MAIN_KIND, &data.name, None)?;
    save_citations(edit, CitationOwner::Name(main_id), &data.name_citations)?;
    for other in &data.other_names {
        let name_id = edit.insert("person_name", &other_name_values(id, other)?)?;
        save_citations(edit, CitationOwner::Name(name_id), &other.citations)?;
    }
    save_citations(edit, CitationOwner::Person(id), &data.citations)?;
    save_events(edit, EventOwner::Person(id), &data.events)?;
    Ok(id)
}

fn insert_name(
    edit: &mut Edit<'_>,
    person_id: i64,
    kind: &str,
    name: &NameFields,
    date: Option<&DateValue>,
) -> AppResult<i64> {
    let mut values = name.values();
    values.push(("person_id", person_id.into()));
    values.push(("kind", Value::Text(kind.to_string())));
    let [date, date_sort] = date_values(date)?;
    values.push(("date", date));
    values.push(("date_sort", date_sort));
    edit.insert("person_name", &values)
}

fn other_name_values(person_id: i64, other: &OtherName) -> AppResult<Vec<(&'static str, Value)>> {
    let mut values = other.name.values();
    values.push(("person_id", person_id.into()));
    values.push(("kind", other.kind.into()));
    let [date, date_sort] = date_values(other.date.as_ref())?;
    values.push(("date", date));
    values.push(("date_sort", date_sort));
    Ok(values)
}

/// The main name of a person ("" parts if the person has none).
pub(super) fn main_name(conn: &Connection, person_id: i64) -> AppResult<NameFields> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {} FROM person_name WHERE person_id = ?1 AND kind = '{MAIN_KIND}'",
        NAME_COLUMNS.join(", ")
    ))?;
    Ok(stmt
        .query_row([person_id], |row| NameFields::from_row(row, 0))
        .optional()?
        .unwrap_or_default())
}

pub(super) fn person_exists(conn: &Connection, id: i64) -> AppResult<bool> {
    Ok(conn
        .query_row("SELECT 1 FROM person WHERE id = ?1", [id], |_| Ok(()))
        .optional()?
        .is_some())
}

/// (id, kind) of every name of a person, oldest first.
fn name_ids(conn: &Connection, person_id: i64) -> AppResult<Vec<(i64, String)>> {
    let mut stmt =
        conn.prepare_cached("SELECT id, kind FROM person_name WHERE person_id = ?1 ORDER BY id")?;
    let rows = stmt.query_map([person_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub(super) fn person_missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("person {id} does not exist"),
    )
}

pub(super) fn now() -> i64 {
    i64::try_from(now_millis()).unwrap_or(i64::MAX)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::tree::TREE_EXTENSION;
    use crate::tree::dates::tests::{date, on, text, year};
    use crate::tree::dates::{Calendar, DateKind};
    use crate::tree::events::PlaceRef;
    use tempfile::TempDir;

    pub fn new_tree() -> (TempDir, TreeFile) {
        let dir = TempDir::new().unwrap();
        let tree = TreeFile::create(&dir.path().join(format!("test.{TREE_EXTENSION}"))).unwrap();
        (dir, tree)
    }

    pub fn name(given: &str, surname: &str) -> NameFields {
        NameFields {
            given: given.into(),
            surname: surname.into(),
            ..NameFields::default()
        }
    }

    pub fn person(given: &str, surname: &str) -> PersonData {
        PersonData {
            sex: Sex::Unknown,
            living: LivingStatus::Auto,
            name: name(given, surname),
            other_names: Vec::new(),
            events: Vec::new(),
            note: String::new(),
            citations: Vec::new(),
            name_citations: Vec::new(),
        }
    }

    fn other(kind: OtherNameKind, given: &str, surname: &str) -> OtherName {
        OtherName {
            id: None,
            kind,
            name: name(given, surname),
            date: None,
            citations: Vec::new(),
        }
    }

    fn count(tree: &TreeFile, table: &str) -> i64 {
        tree.conn
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn creates_and_reads_a_person_with_all_name_parts() {
        let (_dir, mut tree) = new_tree();
        let data = PersonData {
            sex: Sex::Female,
            living: LivingStatus::Deceased,
            name: NameFields {
                prefix: "д-р".into(),
                given: "Мария".into(),
                patronymic: "Иванова".into(),
                surname: "Петрова".into(),
                birth_surname: "Георгиева".into(),
                nickname: "Мими".into(),
                suffix: "ст.".into(),
            },
            other_names: vec![
                other(OtherNameKind::Latin, "Maria", "Petrova"),
                other(OtherNameKind::Religious, "Магдалина", ""),
            ],
            events: Vec::new(),
            note: String::new(),
            citations: Vec::new(),
            name_citations: Vec::new(),
        };
        let id = tree.create_person(data.clone()).unwrap();

        let person = tree.get_person(id).unwrap();
        assert_eq!(person.id, id);
        assert_eq!(person.data.sex, Sex::Female);
        assert_eq!(person.data.living, LivingStatus::Deceased);
        assert_eq!(person.data.name, data.name);
        let kinds: Vec<_> = person.data.other_names.iter().map(|o| o.kind).collect();
        assert_eq!(kinds, vec![OtherNameKind::Latin, OtherNameKind::Religious]);
        assert!(person.data.other_names.iter().all(|o| o.id.is_some()));
        assert_eq!(person.data.other_names[0].name, name("Maria", "Petrova"));
    }

    #[test]
    fn trims_names_and_drops_empty_additional_names() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("  Иван ", " Петров");
        data.other_names = vec![
            other(OtherNameKind::Alias, "  ", ""),
            other(OtherNameKind::Alias, "Ваньо", ""),
        ];
        let id = tree.create_person(data).unwrap();

        let person = tree.get_person(id).unwrap();
        assert_eq!(person.data.name, name("Иван", "Петров"));
        assert_eq!(person.data.other_names.len(), 1);
        assert_eq!(person.data.other_names[0].name.given, "Ваньо");
    }

    #[test]
    fn a_person_may_have_no_name_at_all() {
        let (_dir, mut tree) = new_tree();
        let id = tree.create_person(person("", "")).unwrap();
        assert!(tree.get_person(id).unwrap().data.name.is_empty());
        assert_eq!(tree.list_people().unwrap().len(), 1);
        assert_eq!(tree.history_state().undo.unwrap().subject, "");
    }

    #[test]
    fn refuses_too_long_name_parts() {
        let (_dir, mut tree) = new_tree();
        let long = "я".repeat(MAX_FIELD_CHARS + 1);
        let error = tree.create_person(person(&long, "")).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
        let fits = "я".repeat(MAX_FIELD_CHARS);
        tree.create_person(person(&fits, "")).unwrap();
        assert_eq!(count(&tree, "person"), 1);
    }

    #[test]
    fn updates_names_adds_and_removes_additional_names() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Мария", "Петрова");
        data.other_names = vec![
            other(OtherNameKind::Birth, "Мария", "Георгиева"),
            other(OtherNameKind::Latin, "Maria", "Petrova"),
        ];
        let id = tree.create_person(data).unwrap();
        let saved = tree.get_person(id).unwrap().data;

        let mut changed = saved.clone();
        changed.sex = Sex::Female;
        changed.name.surname = "Иванова".into();
        // Keep the first additional name (changed), drop the second, add a new one.
        changed.other_names = vec![
            OtherName {
                kind: OtherNameKind::Married,
                ..saved.other_names[0].clone()
            },
            other(OtherNameKind::Alias, "Мими", ""),
        ];
        tree.update_person(id, changed).unwrap();

        let person = tree.get_person(id).unwrap();
        assert_eq!(person.data.sex, Sex::Female);
        assert_eq!(person.data.name.surname, "Иванова");
        let names: Vec<_> = person
            .data
            .other_names
            .iter()
            .map(|o| (o.kind, o.name.given.as_str(), o.name.surname.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![
                (OtherNameKind::Married, "Мария", "Георгиева"),
                (OtherNameKind::Alias, "Мими", ""),
            ]
        );
        assert_eq!(person.data.other_names[0].id, saved.other_names[0].id);
        assert_eq!(count(&tree, "person_name"), 3);
    }

    #[test]
    fn saving_an_unchanged_form_adds_no_undo_step() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        data.other_names = vec![other(OtherNameKind::Latin, "Ivan", "Petrov")];
        let id = tree.create_person(data).unwrap();
        let before = tree.get_person(id).unwrap();

        tree.update_person(id, before.data.clone()).unwrap();
        assert_eq!(
            tree.get_person(id).unwrap(),
            before,
            "updated_at did not move"
        );
        assert_eq!(tree.history_state().undo.unwrap().action, Action::AddPerson);
    }

    #[test]
    fn update_refuses_a_name_of_another_person() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "");
        data.other_names = vec![other(OtherNameKind::Alias, "Ваньо", "")];
        let ivan = tree.create_person(data).unwrap();
        let maria = tree.create_person(person("Мария", "")).unwrap();
        let ivans_alias = tree.get_person(ivan).unwrap().data.other_names[0].clone();

        let mut stolen = person("Мария", "");
        stolen.other_names = vec![ivans_alias];
        let error = tree.update_person(maria, stolen).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);
        assert_eq!(tree.get_person(ivan).unwrap().data.other_names.len(), 1);
    }

    #[test]
    fn update_and_delete_report_a_missing_person() {
        let (_dir, mut tree) = new_tree();
        assert_eq!(
            tree.get_person(7).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
        assert_eq!(
            tree.update_person(7, person("x", "")).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
        assert_eq!(
            tree.delete_person(7).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }

    #[test]
    fn delete_removes_the_person_and_all_names() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        data.other_names = vec![other(OtherNameKind::Latin, "Ivan", "Petrov")];
        let id = tree.create_person(data).unwrap();
        let keep = tree.create_person(person("Мария", "")).unwrap();

        tree.delete_person(id).unwrap();
        assert_eq!(count(&tree, "person"), 1);
        assert_eq!(count(&tree, "person_name"), 1);
        assert!(tree.get_person(keep).is_ok());
    }

    #[test]
    fn add_edit_and_delete_can_be_undone_and_redone() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        data.other_names = vec![other(OtherNameKind::Latin, "Ivan", "Petrov")];
        let id = tree.create_person(data).unwrap();
        let added = tree.get_person(id).unwrap();

        let mut changed = added.data.clone();
        changed.name.given = "Иванчо".into();
        changed.other_names.clear();
        tree.update_person(id, changed).unwrap();
        let edited = tree.get_person(id).unwrap();

        tree.delete_person(id).unwrap();
        assert!(tree.list_people().unwrap().is_empty());

        // Undo all three, one at a time.
        let state = tree.history_state();
        assert_eq!(
            state.undo,
            Some(ChangeLabel::new(Action::DeletePerson, "Иванчо Петров"))
        );
        assert!(tree.undo().unwrap());
        assert_eq!(tree.get_person(id).unwrap(), edited);
        assert!(tree.undo().unwrap());
        assert_eq!(tree.get_person(id).unwrap(), added);
        assert!(tree.undo().unwrap());
        assert!(tree.list_people().unwrap().is_empty());
        assert_eq!(count(&tree, "person_name"), 0);
        assert!(!tree.undo().unwrap());

        // And redo them again.
        assert_eq!(
            tree.history_state().redo,
            Some(ChangeLabel::new(Action::AddPerson, "Иван Петров"))
        );
        assert!(tree.redo().unwrap());
        assert_eq!(tree.get_person(id).unwrap(), added);
        assert!(tree.redo().unwrap());
        assert_eq!(tree.get_person(id).unwrap(), edited);
        assert!(tree.redo().unwrap());
        assert!(tree.list_people().unwrap().is_empty());
        assert!(!tree.redo().unwrap());
    }

    #[test]
    fn the_history_is_cleared_when_the_tree_closes() {
        let (dir, mut tree) = new_tree();
        tree.create_person(person("Иван", "")).unwrap();
        assert!(tree.history_state().undo.is_some());
        let path = tree.path().to_path_buf();
        tree.close().unwrap();

        let mut tree = TreeFile::open(&path).unwrap();
        assert_eq!(tree.history_state(), Default::default());
        assert!(!tree.undo().unwrap());
        assert_eq!(tree.list_people().unwrap().len(), 1);
        drop(dir);
    }

    #[test]
    fn lists_people_with_their_names_and_status() {
        let (_dir, mut tree) = new_tree();
        let mut maria = person("Мария", "Петрова");
        maria.sex = Sex::Female;
        maria.living = LivingStatus::Deceased;
        maria.other_names = vec![other(OtherNameKind::Birth, "Мария", "Георгиева")];
        let maria = tree.create_person(maria).unwrap();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();

        let list = tree.list_people().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, maria);
        assert_eq!(list[0].sex, Sex::Female);
        assert!(list[0].deceased);
        assert_eq!(list[0].other_names, vec![name("Мария", "Георгиева")]);
        assert_eq!(list[1].id, ivan);
        assert!(
            !list[1].deceased,
            "auto counts as living until there are events"
        );
        assert!(list[1].other_names.is_empty());
    }

    #[test]
    fn a_person_without_a_main_name_still_shows_up_and_can_be_fixed() {
        let (_dir, mut tree) = new_tree();
        let id = tree.create_person(person("Иван", "")).unwrap();
        tree.conn
            .execute("DELETE FROM person_name WHERE person_id = ?1", [id])
            .unwrap();

        let list = tree.list_people().unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].name.is_empty());

        tree.update_person(id, person("Иван", "Петров")).unwrap();
        assert_eq!(
            tree.get_person(id).unwrap().data.name,
            name("Иван", "Петров")
        );
    }

    #[test]
    fn the_schema_allows_only_one_main_name_per_person() {
        let (_dir, mut tree) = new_tree();
        let id = tree.create_person(person("Иван", "")).unwrap();
        let result = tree.conn.execute(
            "INSERT INTO person_name (person_id, kind) VALUES (?1, 'main')",
            [id],
        );
        assert!(result.is_err());
    }

    #[test]
    fn reads_the_json_the_ui_sends() {
        let json = r#"{
            "sex": "female",
            "living": "auto",
            "name": { "given": "Мария", "birthSurname": "Георгиева" },
            "otherNames": [{ "id": null, "kind": "latin", "name": { "given": "Maria" } }]
        }"#;
        let data: PersonData = serde_json::from_str(json).unwrap();
        assert_eq!(data.sex, Sex::Female);
        assert_eq!(data.name.birth_surname, "Георгиева");
        assert_eq!(data.other_names[0].kind, OtherNameKind::Latin);
    }

    fn event(kind: EventKind, date: Option<DateValue>, place: Option<PlaceRef>) -> EventData {
        EventData {
            date,
            place,
            ..EventData::new(kind)
        }
    }

    fn julian(mut value: DateValue) -> DateValue {
        value.calendar = Calendar::Julian;
        value
    }

    #[test]
    fn saves_events_with_dates_and_places_and_reads_them_in_date_order() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        let mut custom = event(EventKind::Other, None, None);
        custom.custom_kind = "  Кумство ".into();
        custom.description = " на Мария ".into();
        let mut residence = event(
            EventKind::Residence,
            Some(date(DateKind::Plain, year(1900))),
            None,
        );
        // Only "other" keeps a custom type.
        residence.custom_kind = "ignored".into();
        data.events = vec![
            event(EventKind::Death, None, None),
            residence,
            custom,
            event(
                EventKind::Birth,
                Some(julian(date(DateKind::Plain, on(1890, 2, 21)))),
                Some(PlaceRef::New(" с. Баня, обл. Пловдив, България ".into())),
            ),
            event(EventKind::Burial, Some(text("след войната")), None),
        ];
        let id = tree.create_person(data).unwrap();

        let events = tree.get_person(id).unwrap().data.events;
        let kinds: Vec<EventKind> = events.iter().map(|e| e.kind).collect();
        // Dated first (by day), then undated: "other" before death and burial.
        assert_eq!(
            kinds,
            vec![
                EventKind::Birth,
                EventKind::Residence,
                EventKind::Other,
                EventKind::Death,
                EventKind::Burial,
            ]
        );
        assert!(events.iter().all(|e| e.id.is_some()));
        assert_eq!(
            events[0].date,
            Some(julian(date(DateKind::Plain, on(1890, 2, 21))))
        );
        assert_eq!(events[1].custom_kind, "");
        assert_eq!(events[2].custom_kind, "Кумство");
        assert_eq!(events[2].description, "на Мария");
        assert_eq!(events[4].date, Some(text("след войната")));

        let Some(PlaceRef::Id(banya)) = events[0].place else {
            panic!("{:?}", events[0].place)
        };
        assert_eq!(tree.get_place(banya).unwrap().data.name, "Баня");
        assert_eq!(
            tree.custom_event_kinds().unwrap(),
            vec!["Кумство".to_string()]
        );
    }

    #[test]
    fn updates_adds_and_removes_events_in_one_undo_step() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        data.events = vec![
            event(
                EventKind::Birth,
                Some(date(DateKind::Plain, year(1890))),
                None,
            ),
            event(EventKind::Residence, None, None),
        ];
        let id = tree.create_person(data).unwrap();
        let before = tree.get_person(id).unwrap();

        let mut changed = before.data.clone();
        changed.events[0].date = Some(date(DateKind::About, year(1891)));
        changed.events[0].place = Some(PlaceRef::New("Карлово".into()));
        changed.events.remove(1);
        changed.events.push(event(
            EventKind::Death,
            Some(date(DateKind::Plain, year(1950))),
            None,
        ));
        tree.update_person(id, changed).unwrap();

        let after = tree.get_person(id).unwrap();
        let kinds: Vec<EventKind> = after.data.events.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, vec![EventKind::Birth, EventKind::Death]);
        assert_eq!(after.data.events[0].id, before.data.events[0].id);
        assert_eq!(count(&tree, "place"), 1);

        // One undo takes back the events and the new place.
        tree.undo().unwrap();
        assert_eq!(tree.get_person(id).unwrap(), before);
        assert_eq!(count(&tree, "place"), 0);
        tree.redo().unwrap();
        assert_eq!(tree.get_person(id).unwrap(), after);
    }

    #[test]
    fn refuses_an_event_of_another_person_a_missing_place_and_a_bad_date() {
        let (_dir, mut tree) = new_tree();
        let mut ivan = person("Иван", "");
        ivan.events = vec![event(EventKind::Birth, None, None)];
        let ivan = tree.create_person(ivan).unwrap();
        let maria = tree.create_person(person("Мария", "")).unwrap();

        let mut stolen = person("Мария", "");
        stolen.events = tree.get_person(ivan).unwrap().data.events;
        assert_eq!(
            tree.update_person(maria, stolen).unwrap_err().code,
            ErrorCode::RecordNotFound
        );

        let mut nowhere = person("Мария", "");
        nowhere.events = vec![event(EventKind::Birth, None, Some(PlaceRef::Id(42)))];
        assert_eq!(
            tree.update_person(maria, nowhere).unwrap_err().code,
            ErrorCode::RecordNotFound
        );

        let mut impossible = person("Мария", "");
        impossible.events = vec![event(
            EventKind::Birth,
            Some(date(DateKind::Plain, on(1890, 2, 30))),
            None,
        )];
        assert_eq!(
            tree.update_person(maria, impossible).unwrap_err().code,
            ErrorCode::InvalidInput
        );
        assert_eq!(count(&tree, "event"), 1);
        assert_eq!(count(&tree, "place"), 0);
    }

    #[test]
    fn deleting_a_person_deletes_the_events_but_keeps_the_places() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "");
        data.events = vec![event(
            EventKind::Birth,
            None,
            Some(PlaceRef::New("Баня, България".into())),
        )];
        let id = tree.create_person(data).unwrap();
        let before = tree.get_person(id).unwrap();

        tree.delete_person(id).unwrap();
        assert_eq!(count(&tree, "event"), 0);
        assert_eq!(count(&tree, "place"), 2);

        tree.undo().unwrap();
        assert_eq!(tree.get_person(id).unwrap(), before);
    }

    #[test]
    fn additional_names_keep_their_period() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Мария", "Петрова");
        let mut married = other(OtherNameKind::Married, "Мария", "Иванова");
        married.date = Some(DateValue {
            kind: DateKind::Period,
            calendar: Calendar::Gregorian,
            start: Some(year(1912)),
            end: None,
            text: String::new(),
        });
        data.other_names = vec![married.clone()];
        let id = tree.create_person(data).unwrap();

        let saved = tree.get_person(id).unwrap();
        assert_eq!(saved.data.other_names[0].date, married.date);

        let mut changed = saved.data.clone();
        changed.other_names[0].date = None;
        tree.update_person(id, changed).unwrap();
        assert_eq!(tree.get_person(id).unwrap().data.other_names[0].date, None);
    }

    #[test]
    fn the_list_shows_birth_and_death_with_full_place_names() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        data.events = vec![
            event(
                EventKind::Death,
                Some(date(DateKind::Plain, on(1950, 5, 1))),
                None,
            ),
            event(
                EventKind::Birth,
                Some(date(DateKind::Plain, year(1890))),
                Some(PlaceRef::New("с. Баня, обл. Пловдив, България".into())),
            ),
            // A second, later birth (another source): the list shows the first one.
            event(
                EventKind::Birth,
                Some(date(DateKind::Plain, year(1891))),
                None,
            ),
        ];
        tree.create_person(data).unwrap();
        tree.create_person(person("Мария", "")).unwrap();

        let list = tree.list_people().unwrap();
        let birth = list[0].birth.as_ref().unwrap();
        assert_eq!(birth.date, Some(date(DateKind::Plain, year(1890))));
        assert_eq!(birth.place, "Баня, Пловдив, България");
        assert_eq!(
            birth.sort_day,
            Some(dates::day_number(Calendar::Gregorian, 1890, 1, 1))
        );
        let death = list[0].death.as_ref().unwrap();
        assert_eq!(death.date, Some(date(DateKind::Plain, on(1950, 5, 1))));
        assert_eq!(death.place, "");
        assert!(list[0].deceased);
        assert_eq!(list[1].birth, None);
        assert_eq!(list[1].death, None);
    }

    #[test]
    fn deceased_is_worked_out_from_the_events() {
        let (_dir, mut tree) = new_tree();
        let add = |tree: &mut TreeFile, living, events| {
            let mut data = person("x", "");
            data.living = living;
            data.events = events;
            tree.create_person(data).unwrap()
        };
        let this_year = dates::date_of_day(Calendar::Gregorian, dates::today()).0;
        let long_ago = Some(date(DateKind::Plain, year(this_year - 111)));
        let recently = Some(date(DateKind::Plain, year(this_year - 50)));

        let ids = [
            add(&mut tree, LivingStatus::Auto, vec![]),
            add(
                &mut tree,
                LivingStatus::Auto,
                vec![event(EventKind::Death, None, None)],
            ),
            add(
                &mut tree,
                LivingStatus::Auto,
                vec![event(EventKind::Burial, None, None)],
            ),
            add(
                &mut tree,
                LivingStatus::Auto,
                vec![event(EventKind::Birth, long_ago.clone(), None)],
            ),
            add(
                &mut tree,
                LivingStatus::Auto,
                vec![event(EventKind::Baptism, long_ago.clone(), None)],
            ),
            add(
                &mut tree,
                LivingStatus::Auto,
                vec![event(EventKind::Birth, recently, None)],
            ),
            add(
                &mut tree,
                LivingStatus::Auto,
                vec![event(EventKind::Birth, Some(text("отдавна")), None)],
            ),
            add(
                &mut tree,
                LivingStatus::Living,
                vec![event(EventKind::Death, None, None)],
            ),
            add(&mut tree, LivingStatus::Deceased, vec![]),
        ];
        let list = tree.list_people().unwrap();
        let deceased: Vec<bool> = ids
            .iter()
            .map(|id| list.iter().find(|p| p.id == *id).unwrap().deceased)
            .collect();
        assert_eq!(
            deceased,
            vec![false, true, true, true, true, false, false, false, true]
        );
    }

    #[test]
    fn reads_events_in_the_json_the_ui_sends() {
        let json = r#"{
            "sex": "male",
            "living": "auto",
            "name": { "given": "Иван" },
            "otherNames": [],
            "events": [
                { "id": null, "kind": "birth", "customKind": "",
                  "date": { "kind": "about", "calendar": "julian", "start": { "year": 1890 } },
                  "place": { "new": "с. Баня, България" }, "description": "" },
                { "id": 7, "kind": "death", "date": null, "place": { "id": 3 } }
            ]
        }"#;
        let data: PersonData = serde_json::from_str(json).unwrap();
        assert_eq!(
            data.events[0].place,
            Some(PlaceRef::New("с. Баня, България".into()))
        );
        assert_eq!(
            data.events[0].date.as_ref().unwrap().calendar,
            Calendar::Julian
        );
        assert_eq!(data.events[1].place, Some(PlaceRef::Id(3)));
        assert_eq!(
            serde_json::to_value(&data.events[1].place).unwrap(),
            serde_json::json!({ "id": 3 })
        );
    }
}
