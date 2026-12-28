//! Events of a person (birth, death, residence, …) and of a couple (marriage,
//! divorce, …), spec 5.3.
//!
//! Events are saved together with their owner (the edit form sends all of them), so
//! they are part of the owner's undo step. A new place typed into an event is created
//! in the same step (see `places::resolve_place`).

use super::associations::forget_event;
use super::dates::{DateKind, DateValue, date_from_column, date_values};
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
    /// "HH:MM", only with an exact date.
    #[serde(default)]
    pub time: Option<String>,
    /// When a birth was registered, if not at once.
    #[serde(default)]
    pub registered: Option<DateValue>,
    /// A marriage that is both civil and church; the kind is one of the two.
    #[serde(default)]
    pub both_rites: bool,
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

/// Whether the date is an exact day, so that a time can go with it.
pub(super) fn is_exact_day(date: Option<&DateValue>) -> bool {
    date.is_some_and(|date| {
        date.kind == DateKind::Plain && date.start.is_some_and(|start| start.day.is_some())
    })
}

/// Whether the text is a time from "00:00" to "23:59".
pub fn is_time(text: &str) -> bool {
    let &[h1, h2, b':', m1, m2] = text.as_bytes() else {
        return false;
    };
    [h1, h2, m1, m2].iter().all(u8::is_ascii_digit) && (h1, h2) <= (b'2', b'3') && m1 <= b'5'
}

/// Whether the kind is a marriage, which can be both civil and church.
pub(super) fn is_marriage(kind: EventKind) -> bool {
    matches!(kind, EventKind::CivilMarriage | EventKind::ChurchMarriage)
}

/// Sorts events of different kinds: by date, the undated ones last; on one day births
/// first and deaths last, but the timed events of the day by time. `key` gives the sort
/// day, the kind, the time and the id.
pub(super) fn sort_events<T>(
    events: &mut Vec<T>,
    key: impl Fn(&T) -> (Option<i64>, EventKind, Option<String>, i64),
) {
    type Key = (Option<i64>, EventKind, Option<String>, i64);
    fn rank((day, kind, time, id): &Key) -> (bool, Option<i64>, u8, bool, Option<&str>, i64) {
        (
            day.is_none(),
            *day,
            *kind as u8,
            time.is_none(),
            time.as_deref(),
            *id,
        )
    }
    let mut keyed: Vec<(Key, T)> = events.drain(..).map(|event| (key(&event), event)).collect();
    keyed.sort_by(|(a, _), (b, _)| rank(a).cmp(&rank(b)));
    // The timed events of a day share the positions they hold, now by time; the untimed
    // ones stay where they are.
    let mut slots: Vec<Option<T>> = Vec::with_capacity(keyed.len());
    let mut keys = Vec::with_capacity(keyed.len());
    for (key, event) in keyed {
        keys.push(key);
        slots.push(Some(event));
    }
    let mut order: Vec<usize> = (0..keys.len()).collect();
    let mut start = 0;
    while start < keys.len() {
        let day = keys[start].0;
        let end = start + keys[start..].iter().take_while(|key| key.0 == day).count();
        let timed: Vec<usize> = (start..end).filter(|&i| keys[i].2.is_some()).collect();
        let mut by_time = timed.clone();
        by_time.sort_by(|&a, &b| keys[a].2.cmp(&keys[b].2));
        for (&position, index) in timed.iter().zip(by_time) {
            order[position] = index;
        }
        start = end;
    }
    events.extend(order.into_iter().filter_map(|index| slots[index].take()));
}

impl EventData {
    /// An event with nothing but its kind.
    pub fn new(kind: EventKind) -> Self {
        Self {
            id: None,
            kind,
            custom_kind: String::new(),
            date: None,
            time: None,
            registered: None,
            both_rites: false,
            place: None,
            description: String::new(),
            note: String::new(),
            citations: Vec::new(),
        }
    }

    /// Trims the texts and checks the dates. Only `Other` keeps a custom type, only an
    /// exact date a time, only a birth its registration and only a marriage both rites.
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
        let date = self.date.map(DateValue::cleaned).transpose()?.flatten();
        let time = self.time.filter(|_| is_exact_day(date.as_ref()));
        if let Some(time) = &time
            && !is_time(time)
        {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                format!("{time:?} is not a time"),
            ));
        }
        let registered = self
            .registered
            .filter(|_| self.kind == EventKind::Birth)
            .map(DateValue::cleaned)
            .transpose()?
            .flatten();
        Ok(Self {
            custom_kind,
            description: trimmed_text(&self.description, MAX_DESCRIPTION_CHARS, "description")?,
            date,
            time,
            registered,
            both_rites: self.both_rites && is_marriage(self.kind),
            place,
            note: cleaned_note(&self.note)?,
            citations: cleaned_citations(self.citations)?,
            ..self
        })
    }
}

/// The events of a person or couple in the order of `sort_events`.
pub(super) fn owner_events(conn: &Connection, owner: EventOwner) -> AppResult<Vec<EventData>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id, kind, custom_kind, date, date_sort, place_id, description, note,
                time, registered, both_rites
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
            (
                row.get::<_, Option<String>>(8)?,
                row.get::<_, Option<String>>(9)?,
                row.get::<_, bool>(10)?,
            ),
        ))
    })?;
    let mut events = Vec::new();
    for row in rows {
        let (id, kind, custom_kind, date, sort_day, place_id, description, note, details) = row?;
        let (time, registered, both_rites) = details;
        let kind = EventKind::parse(&kind)?;
        let event = EventData {
            id: Some(id),
            kind,
            custom_kind,
            date: date_from_column(date)?,
            time,
            registered: date_from_column(registered)?,
            both_rites,
            place: place_id.map(PlaceRef::Id),
            description,
            note,
            citations: owner_citations(conn, CitationOwner::Event(id))?,
        };
        events.push((id, sort_day, event));
    }
    sort_events(&mut events, |(id, sort_day, event)| {
        (*sort_day, event.kind, event.time.clone(), *id)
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
    let [registered, _] = date_values(event.registered.as_ref())?;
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
        ("time", event.time.clone().into()),
        ("registered", registered),
        ("both_rites", event.both_rites.into()),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::Calendar;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::people::tests::{new_tree, person};

    fn exact(day: u8) -> DateValue {
        date(DateKind::Plain, on(1890, 3, day))
    }

    fn at(kind: EventKind, day: u8, time: Option<&str>) -> EventData {
        EventData {
            date: Some(exact(day)),
            time: time.map(str::to_string),
            ..EventData::new(kind)
        }
    }

    #[test]
    fn a_time_stays_only_with_an_exact_date() {
        let time = |date: Option<DateValue>| {
            EventData {
                date,
                time: Some("14:30".into()),
                ..EventData::new(EventKind::Birth)
            }
            .cleaned()
            .unwrap()
            .time
        };
        assert_eq!(time(Some(exact(5))).as_deref(), Some("14:30"));
        let julian = DateValue {
            calendar: Calendar::Julian,
            ..exact(5)
        };
        assert_eq!(time(Some(julian)).as_deref(), Some("14:30"));
        assert_eq!(time(None), None);
        assert_eq!(time(Some(date(DateKind::Plain, year(1890)))), None);
        assert_eq!(time(Some(date(DateKind::About, on(1890, 3, 5)))), None);
    }

    #[test]
    fn a_wrong_time_is_refused() {
        for good in ["00:00", "09:05", "19:59", "23:59"] {
            assert!(is_time(good), "{good}");
        }
        for bad in [
            "", "24:00", "12:60", "9:05", "12-30", "12:3a", "12:30:00", "1ч:30",
        ] {
            assert!(!is_time(bad), "{bad}");
            let error = at(EventKind::Birth, 5, Some(bad)).cleaned().unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidInput);
        }
        // Without an exact date it is dropped, not refused.
        let undated = EventData {
            time: Some("99:99".into()),
            ..EventData::new(EventKind::Birth)
        };
        assert_eq!(undated.cleaned().unwrap().time, None);
    }

    #[test]
    fn registration_is_for_births_and_both_rites_for_marriages() {
        let full = |kind| {
            EventData {
                registered: Some(exact(9)),
                both_rites: true,
                ..EventData::new(kind)
            }
            .cleaned()
            .unwrap()
        };
        let birth = full(EventKind::Birth);
        assert_eq!(
            (birth.registered, birth.both_rites),
            (Some(exact(9)), false)
        );
        for kind in [EventKind::CivilMarriage, EventKind::ChurchMarriage] {
            let marriage = full(kind);
            assert_eq!((marriage.registered, marriage.both_rites), (None, true));
        }
        let other = full(EventKind::Divorce);
        assert_eq!((other.registered, other.both_rites), (None, false));
        // A registration date is checked like any other.
        let wrong = EventData {
            registered: Some(date(DateKind::Plain, on(1890, 13, 1))),
            ..EventData::new(EventKind::Birth)
        };
        assert!(wrong.cleaned().is_err());
    }

    #[test]
    fn details_are_saved_changed_and_undone() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        data.events = vec![EventData {
            registered: Some(exact(20)),
            ..at(EventKind::Birth, 5, Some("14:30"))
        }];
        let id = tree.create_person(data).unwrap();
        let saved = tree.get_person(id).unwrap().data;
        assert_eq!(saved.events[0].time.as_deref(), Some("14:30"));
        assert_eq!(saved.events[0].registered, Some(exact(20)));

        let mut changed = saved.clone();
        changed.events[0].date = Some(date(DateKind::Plain, year(1890)));
        changed.events[0].registered = None;
        tree.update_person(id, changed).unwrap();
        let now = tree.get_person(id).unwrap().data;
        assert_eq!(
            (&now.events[0].time, &now.events[0].registered),
            (&None, &None)
        );

        tree.undo().unwrap();
        assert_eq!(tree.get_person(id).unwrap().data.events, saved.events);
    }

    #[test]
    fn timed_events_of_a_day_go_by_time_and_the_rest_stay() {
        let order = |events: &[(EventKind, u8, Option<&str>)]| -> Vec<i64> {
            let mut list: Vec<(i64, EventData)> = (1..)
                .zip(events)
                .map(|(id, &(kind, day, time))| (id, at(kind, day, time)))
                .collect();
            sort_events(&mut list, |(id, event)| {
                let day = event.date.as_ref().and_then(DateValue::sort_day);
                (day, event.kind, event.time.clone(), *id)
            });
            list.into_iter().map(|(id, _)| id).collect()
        };
        use EventKind::{Baptism, Birth, Death, Residence};
        // Without times: birth first, death last.
        assert_eq!(
            order(&[(Death, 5, None), (Baptism, 5, None), (Birth, 5, None)]),
            [3, 2, 1]
        );
        // Of one kind the timed ones come first, by time.
        assert_eq!(
            order(&[
                (Birth, 5, None),
                (Birth, 5, Some("14:30")),
                (Birth, 5, Some("09:00"))
            ]),
            [3, 2, 1]
        );
        // Of mixed kinds too; the untimed baptism keeps its place, other days as well.
        assert_eq!(
            order(&[
                (Residence, 5, Some("08:00")),
                (Baptism, 5, None),
                (Birth, 5, Some("10:00")),
                (Death, 5, Some("09:00")),
                (Death, 4, Some("23:00")),
            ]),
            [5, 1, 2, 4, 3]
        );
    }
}
