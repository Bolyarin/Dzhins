//! Events of a person (birth, death, residence, …) and of a couple (marriage,
//! divorce, …), spec 5.3.
//!
//! Events are saved together with their owner (the edit form sends all of them), so
//! they are part of the owner's undo step. A new place typed into an event is created
//! in the same step (see `places::resolve_place`).

use super::associations::forget_event;
use super::dates::{DateValue, date_from_column, date_values};
use super::history::{Edit, removed};
use super::media::{MediaOwner, unlink_all};
use super::people::MAX_FIELD_CHARS;
use super::places::{place_exists, resolve_place};
use super::sources::{
    CitationData, CitationOwner, cleaned_citations, cleaned_note, owner_citations, save_citations,
};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::Connection;
use rusqlite::types::Value;
use serde::{Deserialize, Serialize};

/// Longest event description, in characters.
pub const MAX_DESCRIPTION_CHARS: usize = 1000;

text_enum!(
    /// Undated events keep this order: birth first, death and burial last.
    EventKind {
        Birth = "birth",
        Baptism = "baptism",
        Education = "education",
        Occupation = "occupation",
        Residence = "residence",
        Migration = "migration",
        Military = "military",
        Religion = "religion",
        Award = "award",
        Engagement = "engagement",
        CivilMarriage = "civil_marriage",
        ChurchMarriage = "church_marriage",
        Separation = "separation",
        Divorce = "divorce",
        Other = "other",
        Death = "death",
        Burial = "burial",
    }
);

impl EventKind {
    /// Whether the kind fits the owner: couple kinds for couples, the rest for people
    /// ("other" fits both).
    fn fits(self, owner: EventOwner) -> bool {
        let couple = matches!(
            self,
            Self::Engagement
                | Self::CivilMarriage
                | Self::ChurchMarriage
                | Self::Separation
                | Self::Divorce
        );
        self == Self::Other || couple == matches!(owner, EventOwner::Family(_))
    }
}

/// Whom an event belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum EventOwner {
    Person(i64),
    Family(i64),
}

impl EventOwner {
    fn column(self) -> &'static str {
        match self {
            Self::Person(_) => "person_id",
            Self::Family(_) => "family_id",
        }
    }

    fn id(self) -> i64 {
        match self {
            Self::Person(id) | Self::Family(id) => id,
        }
    }
}

/// The place of an event: one that exists, or a new one typed as a comma-separated
/// path ("с. Баня, обл. Пловдив, България"), created when the event is saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaceRef {
    Id(i64),
    New(String),
}

/// An event as the edit form sends and gets it. `id` is None until it is saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventData {
    #[serde(default)]
    pub id: Option<i64>,
    pub kind: EventKind,
    /// The user's own type for kind `Other` (e.g. "Кумство").
    #[serde(default)]
    pub custom_kind: String,
    #[serde(default)]
    pub date: Option<DateValue>,
    #[serde(default)]
    pub place: Option<PlaceRef>,
    #[serde(default)]
    pub description: String,
    /// A formatted note (HTML; "" for none).
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub citations: Vec<CitationData>,
}

impl EventData {
    /// Trims the texts and checks the date. Only `Other` keeps a custom type.
    pub(super) fn cleaned(self) -> AppResult<Self> {
        let custom_kind = if self.kind == EventKind::Other {
            trimmed_text(&self.custom_kind, MAX_FIELD_CHARS, "event type")?
        } else {
            String::new()
        };
        let place = match self.place {
            Some(PlaceRef::New(path)) if path.trim().is_empty() => None,
            Some(PlaceRef::New(path)) => Some(PlaceRef::New(path.trim().to_string())),
            other => other,
        };
        Ok(Self {
            custom_kind,
            description: trimmed_text(&self.description, MAX_DESCRIPTION_CHARS, "description")?,
            date: self.date.map(DateValue::cleaned).transpose()?.flatten(),
            place,
            note: cleaned_note(&self.note)?,
            citations: cleaned_citations(self.citations)?,
            ..self
        })
    }
}

/// The events of a person or couple: by date, the undated ones last (birth first,
/// death last).
pub(super) fn owner_events(conn: &Connection, owner: EventOwner) -> AppResult<Vec<EventData>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id, kind, custom_kind, date, date_sort, place_id, description, note
         FROM event WHERE {} = ?1",
        owner.column()
    ))?;
    let rows = stmt.query_map([owner.id()], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<i64>>(4)?,
            row.get::<_, Option<i64>>(5)?,
            row.get::<_, String>(6)?,
            row.get::<_, String>(7)?,
        ))
    })?;
    let mut events = Vec::new();
    for row in rows {
        let (id, kind, custom_kind, date, sort_day, place_id, description, note) = row?;
        let kind = EventKind::parse(&kind)?;
        let event = EventData {
            id: Some(id),
            kind,
            custom_kind,
            date: date_from_column(date)?,
            place: place_id.map(PlaceRef::Id),
            description,
            note,
            citations: owner_citations(conn, CitationOwner::Event(id))?,
        };
        events.push((sort_day, kind, event));
    }
    events.sort_by_key(|(sort_day, kind, event)| {
        (sort_day.is_none(), *sort_day, *kind as u8, event.id)
    });
    Ok(events.into_iter().map(|(_, _, event)| event).collect())
}

/// Makes the saved events of a person or couple match `events` (cleaned): adds,
/// changes and deletes rows as needed.
/// Takes away what refers to an event that is going to be deleted: its citations and
/// media links; relations about it stay without it.
pub(super) fn clear_event(edit: &mut Edit<'_>, event: i64) -> AppResult<()> {
    save_citations(edit, CitationOwner::Event(event), &[])?;
    unlink_all(edit, MediaOwner::Event(event))?;
    forget_event(edit, event)
}

pub(super) fn save_events(
    edit: &mut Edit<'_>,
    owner: EventOwner,
    events: &[EventData],
) -> AppResult<()> {
    if let Some(event) = events.iter().find(|event| !event.kind.fits(owner)) {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            format!("a {:?} event does not fit {owner:?}", event.kind),
        ));
    }
    let existing = event_ids(edit.conn(), owner)?;
    for event in removed(&existing, events, |event| event.id) {
        clear_event(edit, event)?;
    }
    let ids = edit.sync(
        "event",
        &existing,
        events,
        |event| event.id,
        |edit, event| event_values(edit, owner, event),
    )?;
    for (event, id) in events.iter().zip(ids) {
        save_citations(edit, CitationOwner::Event(id), &event.citations)?;
    }
    Ok(())
}

fn event_ids(conn: &Connection, owner: EventOwner) -> AppResult<Vec<i64>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id FROM event WHERE {} = ?1 ORDER BY id",
        owner.column()
    ))?;
    let rows = stmt.query_map([owner.id()], |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn event_values(
    edit: &mut Edit<'_>,
    owner: EventOwner,
    event: &EventData,
) -> AppResult<Vec<(&'static str, Value)>> {
    let place_id = match &event.place {
        None => Value::Null,
        Some(PlaceRef::Id(id)) => {
            if !place_exists(edit.conn(), *id)? {
                return Err(AppError::new(
                    ErrorCode::RecordNotFound,
                    format!("place {id} does not exist"),
                ));
            }
            Value::Integer(*id)
        }
        Some(PlaceRef::New(path)) => Value::Integer(resolve_place(edit, path)?),
    };
    let [date, date_sort] = date_values(event.date.as_ref())?;
    let (person_id, family_id) = match owner {
        EventOwner::Person(id) => (Some(id), None),
        EventOwner::Family(id) => (None, Some(id)),
    };
    Ok(vec![
        ("person_id", person_id.into()),
        ("family_id", family_id.into()),
        ("kind", event.kind.into()),
        ("custom_kind", Value::Text(event.custom_kind.clone())),
        ("date", date),
        ("date_sort", date_sort),
        ("place_id", place_id),
        ("description", Value::Text(event.description.clone())),
        ("note", Value::Text(event.note.clone())),
    ])
}

impl TreeFile {
    /// The user's own event types used so far, for suggestions while typing.
    pub fn custom_event_kinds(&self) -> AppResult<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT DISTINCT custom_kind FROM event
             WHERE kind = 'other' AND custom_kind <> '' ORDER BY custom_kind",
        )?;
        let rows = stmt.query_map([], |row| row.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
}
