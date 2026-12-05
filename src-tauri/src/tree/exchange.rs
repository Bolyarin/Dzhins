//! A whole tree as plain data, for the GEDCOM import and export (spec 8). Records
//! point to each other by their index in the lists, not by database ids, so the
//! GEDCOM side never needs to know about the database.
//!
//! [`TreeFile::write_data`] fills a new, empty tree from it (the import is not an undo
//! step, spec 8.1.1). Texts that are too long for the app are shortened instead of
//! failing, so that a big file never stops at one odd value.

use super::TreeFile;
use super::dates::{DateKind, DateValue, MAX_DATE_TEXT_CHARS, date_values};
use super::events::{EventKind, MAX_DESCRIPTION_CHARS};
use super::families::{ChildRelation, FamilyKind};
use super::history::Edit;
use super::media::{CROP_SCALE, Crop, MAX_FILE_NAME_CHARS, MediaKind, MediaOwner, insert_link};
use super::people::{
    LivingStatus, MAIN_KIND, MAX_FIELD_CHARS, NameFields, OtherNameKind, Sex, now,
};
use super::places::{MAX_PATH_PARTS, resolve_place};
use super::sources::{MAX_DETAIL_CHARS, MAX_NOTE_CHARS, MAX_RELIABILITY};
use crate::error::AppResult;
use rusqlite::OptionalExtension;
use rusqlite::types::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Default)]
pub struct TreeData {
    pub people: Vec<XPerson>,
    pub families: Vec<XFamily>,
    pub sources: Vec<XSource>,
    pub repositories: Vec<XRepository>,
    pub media: Vec<XMedia>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct XPerson {
    pub sex: Sex,
    pub living: LivingStatus,
    pub name: NameFields,
    pub name_citations: Vec<XCitation>,
    pub other_names: Vec<XName>,
    pub events: Vec<XEvent>,
    /// A formatted note (HTML; "" for none).
    pub note: String,
    pub citations: Vec<XCitation>,
    /// Indices into [`TreeData::media`].
    pub media: Vec<usize>,
    pub photo: Option<XPhoto>,
}

impl Default for XPerson {
    fn default() -> Self {
        Self {
            sex: Sex::Unknown,
            living: LivingStatus::Auto,
            name: NameFields::default(),
            name_citations: Vec::new(),
            other_names: Vec::new(),
            events: Vec::new(),
            note: String::new(),
            citations: Vec::new(),
            media: Vec::new(),
            photo: None,
        }
    }
}

/// The profile photo. Without a crop the import takes the biggest square in the middle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct XPhoto {
    pub media: usize,
    pub crop: Option<Crop>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct XName {
    pub kind: OtherNameKind,
    pub name: NameFields,
    pub date: Option<DateValue>,
    pub citations: Vec<XCitation>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct XEvent {
    pub kind: EventKind,
    pub custom_kind: String,
    pub date: Option<DateValue>,
    pub place: Option<XPlace>,
    pub description: String,
    pub note: String,
    pub citations: Vec<XCitation>,
    pub media: Vec<usize>,
}

impl XEvent {
    pub fn new(kind: EventKind) -> Self {
        Self {
            kind,
            custom_kind: String::new(),
            date: None,
            place: None,
            description: String::new(),
            note: String::new(),
            citations: Vec::new(),
            media: Vec::new(),
        }
    }
}

/// A place as a comma-separated path, smallest place first ("Баня, Пловдив, България"),
/// with the coordinates of the smallest place.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct XPlace {
    pub path: String,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct XCitation {
    /// Index into [`TreeData::sources`].
    pub source: usize,
    pub page: String,
    pub date: Option<DateValue>,
    pub reliability: Option<u8>,
    /// Plain text.
    pub note: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct XFamily {
    pub kind: FamilyKind,
    pub partner1: Option<usize>,
    pub partner2: Option<usize>,
    pub children: Vec<XChild>,
    pub events: Vec<XEvent>,
    pub note: String,
    pub citations: Vec<XCitation>,
    pub media: Vec<usize>,
}

impl Default for XFamily {
    fn default() -> Self {
        Self {
            kind: FamilyKind::Unknown,
            partner1: None,
            partner2: None,
            children: Vec::new(),
            events: Vec::new(),
            note: String::new(),
            citations: Vec::new(),
            media: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct XChild {
    pub person: usize,
    /// The relation to partner 1.
    pub relation1: ChildRelation,
    /// The relation to partner 2.
    pub relation2: ChildRelation,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct XSource {
    pub title: String,
    pub author: String,
    pub publication: String,
    pub repository: Option<usize>,
    pub note: String,
    pub media: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct XRepository {
    pub name: String,
    pub address: String,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct XMedia {
    /// The stored file (`media_file.id`).
    pub file_id: i64,
    pub kind: MediaKind,
    pub file_name: String,
    pub title: String,
    pub date: Option<DateValue>,
    pub place: Option<XPlace>,
    pub description: String,
    pub note: String,
}

/// How many records a write added.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct WriteCounts {
    pub people: usize,
    pub families: usize,
    pub places: usize,
    pub sources: usize,
    pub repositories: usize,
    pub media: usize,
}

impl TreeFile {
    /// Fills a new tree with `data` in one transaction, outside the history. Indices that
    /// point nowhere are skipped. A couple with no partners and fewer than two children
    /// (which the app does not allow, spec 5.6) is skipped too.
    pub fn write_data(&mut self, data: &TreeData) -> AppResult<WriteCounts> {
        let mut edit = Edit::untracked(&mut self.conn)?;
        let mut writer = Writer {
            now: now(),
            places: HashMap::new(),
            repositories: Vec::new(),
            sources: Vec::new(),
            media: Vec::new(),
            people: Vec::new(),
        };
        let counts = writer.write(&mut edit, data)?;
        edit.finish()?;
        Ok(counts)
    }
}

struct Writer {
    now: i64,
    /// Place paths already resolved.
    places: HashMap<String, Option<i64>>,
    repositories: Vec<i64>,
    sources: Vec<i64>,
    media: Vec<i64>,
    people: Vec<i64>,
}

impl Writer {
    fn write(&mut self, edit: &mut Edit<'_>, data: &TreeData) -> AppResult<WriteCounts> {
        for repository in &data.repositories {
            let id = edit.insert(
                "repository",
                &[
                    ("name", text(&repository.name, MAX_DETAIL_CHARS)),
                    ("address", text(&repository.address, MAX_DETAIL_CHARS)),
                    ("note", text(&repository.note, MAX_NOTE_CHARS)),
                ],
            )?;
            self.repositories.push(id);
        }
        for source in &data.sources {
            let repository = source
                .repository
                .and_then(|index| self.repositories.get(index).copied());
            let id = edit.insert(
                "source",
                &[
                    ("title", text(&source.title, MAX_DETAIL_CHARS)),
                    ("author", text(&source.author, MAX_DETAIL_CHARS)),
                    ("publication", text(&source.publication, MAX_DETAIL_CHARS)),
                    ("repository_id", repository.into()),
                    ("note", text(&source.note, MAX_NOTE_CHARS)),
                ],
            )?;
            self.sources.push(id);
        }
        for media in &data.media {
            let place = self.place(edit, media.place.as_ref())?;
            let [date, date_sort] = date_values(checked_date(media.date.as_ref()).as_ref())?;
            let id = edit.insert(
                "media",
                &[
                    ("file_id", media.file_id.into()),
                    ("kind", media.kind.into()),
                    ("file_name", text(&media.file_name, MAX_FILE_NAME_CHARS)),
                    ("title", text(&media.title, MAX_DETAIL_CHARS)),
                    ("date", date),
                    ("date_sort", date_sort),
                    ("place_id", place.into()),
                    (
                        "description",
                        text(&media.description, MAX_DESCRIPTION_CHARS),
                    ),
                    ("note", text(&media.note, MAX_NOTE_CHARS)),
                    ("added_at", self.now.into()),
                ],
            )?;
            self.media.push(id);
        }
        for (index, source) in data.sources.iter().enumerate() {
            self.link(edit, &source.media, MediaOwner::Source(self.sources[index]))?;
        }
        for person in &data.people {
            let id = self.person(edit, person)?;
            self.people.push(id);
        }
        let mut families = 0;
        for family in &data.families {
            if self.family(edit, family)? {
                families += 1;
            }
        }
        let places = edit
            .conn()
            .query_row("SELECT count(*) FROM place", [], |row| row.get::<_, i64>(0))?;
        Ok(WriteCounts {
            people: self.people.len(),
            families,
            places: usize::try_from(places).unwrap_or_default(),
            sources: self.sources.len(),
            repositories: self.repositories.len(),
            media: self.media.len(),
        })
    }

    fn person(&mut self, edit: &mut Edit<'_>, person: &XPerson) -> AppResult<i64> {
        let id = edit.insert(
            "person",
            &[
                ("sex", person.sex.into()),
                ("living", person.living.into()),
                ("note", text(&person.note, MAX_NOTE_CHARS)),
                ("created_at", self.now.into()),
                ("updated_at", self.now.into()),
            ],
        )?;
        let main = insert_name(edit, id, MAIN_KIND, &person.name, None)?;
        self.citations(edit, ("name_id", main), &person.name_citations)?;
        for other in &person.other_names {
            let name = insert_name(
                edit,
                id,
                other.kind.as_str(),
                &other.name,
                other.date.as_ref(),
            )?;
            self.citations(edit, ("name_id", name), &other.citations)?;
        }
        for event in &person.events {
            self.event(edit, ("person_id", id), event)?;
        }
        self.citations(edit, ("person_id", id), &person.citations)?;
        self.link(edit, &person.media, MediaOwner::Person(id))?;
        if let Some(photo) = person.photo {
            self.photo(edit, id, photo)?;
        }
        Ok(id)
    }

    /// Sets the profile photo if the media item is a picture; connects it with the
    /// person if it is not yet (spec 5.1).
    fn photo(&mut self, edit: &mut Edit<'_>, person: i64, photo: XPhoto) -> AppResult<()> {
        let Some(&media) = self.media.get(photo.media) else {
            return Ok(());
        };
        let size: Option<(Option<i64>, Option<i64>)> = edit
            .conn()
            .query_row(
                "SELECT media_file.width, media_file.height FROM media
                 JOIN media_file ON media_file.id = media.file_id
                 WHERE media.id = ?1 AND media_file.thumbnail IS NOT NULL",
                [media],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((width, height)) = size else {
            return Ok(());
        };
        let crop = photo
            .crop
            .unwrap_or_else(|| middle_square(width.unwrap_or(1), height.unwrap_or(1)));
        self.link(edit, &[photo.media], MediaOwner::Person(person))?;
        edit.update(
            "person",
            person,
            &[
                ("photo_id", media.into()),
                ("photo_crop", Value::Text(crop.as_text())),
            ],
        )
    }

    /// Writes a couple; false if it was skipped.
    fn family(&mut self, edit: &mut Edit<'_>, family: &XFamily) -> AppResult<bool> {
        let partner =
            |index: Option<usize>| index.and_then(|index| self.people.get(index).copied());
        let partner1 = partner(family.partner1);
        let mut partner2 = partner(family.partner2);
        if partner1.is_some() && partner1 == partner2 {
            partner2 = None;
        }
        let mut seen = HashSet::new();
        let children: Vec<(i64, &XChild)> = family
            .children
            .iter()
            .filter_map(|child| self.people.get(child.person).map(|&id| (id, child)))
            .filter(|(id, _)| Some(*id) != partner1 && Some(*id) != partner2 && seen.insert(*id))
            .collect();
        if partner1.is_none() && partner2.is_none() && children.len() < 2 {
            return Ok(false);
        }
        let id = edit.insert(
            "family",
            &[
                ("kind", family.kind.into()),
                ("partner1_id", partner1.into()),
                ("partner2_id", partner2.into()),
                ("note", text(&family.note, MAX_NOTE_CHARS)),
            ],
        )?;
        for (person, child) in children {
            edit.insert(
                "family_child",
                &[
                    ("family_id", id.into()),
                    ("person_id", person.into()),
                    ("relation1", child.relation1.into()),
                    ("relation2", child.relation2.into()),
                ],
            )?;
        }
        for event in &family.events {
            self.event(edit, ("family_id", id), event)?;
        }
        self.citations(edit, ("family_id", id), &family.citations)?;
        self.link(edit, &family.media, MediaOwner::Family(id))?;
        Ok(true)
    }

    fn event(
        &mut self,
        edit: &mut Edit<'_>,
        owner: (&'static str, i64),
        event: &XEvent,
    ) -> AppResult<()> {
        let couple = owner.0 == "family_id";
        // A kind that does not fit the owner keeps its name as an "other" event.
        let (kind, custom_kind) = if event.kind == EventKind::Other {
            (EventKind::Other, event.custom_kind.clone())
        } else if is_couple_kind(event.kind) == couple {
            (event.kind, String::new())
        } else {
            (EventKind::Other, event.kind.as_str().to_string())
        };
        let place = self.place(edit, event.place.as_ref())?;
        let [date, date_sort] = date_values(checked_date(event.date.as_ref()).as_ref())?;
        let id = edit.insert(
            "event",
            &[
                (owner.0, owner.1.into()),
                ("kind", kind.into()),
                ("custom_kind", text(&custom_kind, MAX_FIELD_CHARS)),
                ("date", date),
                ("date_sort", date_sort),
                ("place_id", place.into()),
                (
                    "description",
                    text(&event.description, MAX_DESCRIPTION_CHARS),
                ),
                ("note", text(&event.note, MAX_NOTE_CHARS)),
            ],
        )?;
        self.citations(edit, ("event_id", id), &event.citations)?;
        self.link(edit, &event.media, MediaOwner::Event(id))
    }

    fn citations(
        &mut self,
        edit: &mut Edit<'_>,
        owner: (&'static str, i64),
        citations: &[XCitation],
    ) -> AppResult<()> {
        for citation in citations {
            let Some(&source) = self.sources.get(citation.source) else {
                continue;
            };
            let [date, date_sort] = date_values(checked_date(citation.date.as_ref()).as_ref())?;
            let reliability = citation
                .reliability
                .map(|value| i64::from(value.min(MAX_RELIABILITY)));
            edit.insert(
                "citation",
                &[
                    ("source_id", source.into()),
                    (owner.0, owner.1.into()),
                    ("page", text(&citation.page, MAX_DETAIL_CHARS)),
                    ("date", date),
                    ("date_sort", date_sort),
                    ("reliability", reliability.into()),
                    ("note", text(&citation.note, MAX_DETAIL_CHARS)),
                ],
            )?;
        }
        Ok(())
    }

    /// Connects media items with a record, each once.
    fn link(&mut self, edit: &mut Edit<'_>, media: &[usize], owner: MediaOwner) -> AppResult<()> {
        let mut seen = HashSet::new();
        for &index in media {
            let Some(&id) = self.media.get(index) else {
                continue;
            };
            if !seen.insert(id) {
                continue;
            }
            let (column, owner_id) = owner.column_and_id();
            let linked: bool = edit
                .conn()
                .prepare_cached(&format!(
                    "SELECT 1 FROM media_link WHERE media_id = ?1 AND {column} = ?2"
                ))?
                .query_row([id, owner_id], |_| Ok(()))
                .optional()?
                .is_some();
            if !linked {
                insert_link(edit, id, owner)?;
            }
        }
        Ok(())
    }

    /// The place of a path, created if needed; coordinates go to the smallest place if
    /// it has none. None for an empty path.
    fn place(&mut self, edit: &mut Edit<'_>, place: Option<&XPlace>) -> AppResult<Option<i64>> {
        let Some(place) = place else {
            return Ok(None);
        };
        let path = clean_path(&place.path);
        if path.is_empty() {
            return Ok(None);
        }
        let id = match self.places.get(&path) {
            Some(id) => *id,
            None => {
                let id = Some(resolve_place(edit, &path)?);
                self.places.insert(path, id);
                id
            }
        };
        if let (Some(id), Some(latitude), Some(longitude)) = (id, place.latitude, place.longitude)
            && (-90.0..=90.0).contains(&latitude)
            && (-180.0..=180.0).contains(&longitude)
        {
            let has: Option<f64> =
                edit.conn()
                    .query_row("SELECT latitude FROM place WHERE id = ?1", [id], |row| {
                        row.get(0)
                    })?;
            if has.is_none() {
                edit.update(
                    "place",
                    id,
                    &[
                        ("latitude", Value::Real(latitude)),
                        ("longitude", Value::Real(longitude)),
                    ],
                )?;
            }
        }
        Ok(id)
    }
}

fn insert_name(
    edit: &mut Edit<'_>,
    person: i64,
    kind: &str,
    name: &NameFields,
    date: Option<&DateValue>,
) -> AppResult<i64> {
    let [date, date_sort] = date_values(checked_date(date).as_ref())?;
    edit.insert(
        "person_name",
        &[
            ("person_id", person.into()),
            ("kind", Value::Text(kind.to_string())),
            ("prefix", text(&name.prefix, MAX_FIELD_CHARS)),
            ("given", text(&name.given, MAX_FIELD_CHARS)),
            ("patronymic", text(&name.patronymic, MAX_FIELD_CHARS)),
            ("surname", text(&name.surname, MAX_FIELD_CHARS)),
            ("birth_surname", text(&name.birth_surname, MAX_FIELD_CHARS)),
            ("nickname", text(&name.nickname, MAX_FIELD_CHARS)),
            ("suffix", text(&name.suffix, MAX_FIELD_CHARS)),
            ("date", date),
            ("date_sort", date_sort),
        ],
    )
}

fn is_couple_kind(kind: EventKind) -> bool {
    matches!(
        kind,
        EventKind::Engagement
            | EventKind::CivilMarriage
            | EventKind::ChurchMarriage
            | EventKind::Separation
            | EventKind::Divorce
    )
}

/// A trimmed text of at most `max` characters, as a database value.
fn text(value: &str, max: usize) -> Value {
    Value::Text(clip(value, max))
}

/// Trims a text and cuts it to at most `max` characters.
pub fn clip(value: &str, max: usize) -> String {
    let trimmed = value.trim();
    match trimmed.char_indices().nth(max) {
        Some((end, _)) => trimmed[..end].trim_end().to_string(),
        None => trimmed.to_string(),
    }
}

/// A date the app accepts: checked, or kept as (shortened) free text if it is not valid.
fn checked_date(date: Option<&DateValue>) -> Option<DateValue> {
    let date = date?.clone();
    match date.clone().cleaned() {
        Ok(cleaned) => cleaned,
        Err(_) => {
            let text = if date.kind == DateKind::Text {
                date.text
            } else {
                String::new()
            };
            let text = clip(&text, MAX_DATE_TEXT_CHARS);
            (!text.is_empty()).then(|| DateValue {
                kind: DateKind::Text,
                calendar: Default::default(),
                start: None,
                end: None,
                text,
            })
        }
    }
}

/// A place path the app accepts: no empty parts, each part short enough, at most
/// [`MAX_PATH_PARTS`] parts (the smallest extra ones are joined into the first).
fn clean_path(path: &str) -> String {
    let mut parts: Vec<String> = path
        .split(',')
        .map(|part| clip(part, MAX_FIELD_CHARS))
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() > MAX_PATH_PARTS {
        let extra = parts.len() - MAX_PATH_PARTS + 1;
        let first = clip(&parts[..extra].join(" / "), MAX_FIELD_CHARS);
        parts.splice(..extra, [first]);
    }
    parts.join(", ")
}

/// The biggest square in the middle of a picture, as a crop.
pub fn middle_square(width: i64, height: i64) -> Crop {
    let (width, height) = (width.max(1), height.max(1));
    let scale = i64::from(CROP_SCALE);
    if width >= height {
        let side = (height * scale / width).clamp(1, scale);
        Crop {
            x: u32::try_from((scale - side) / 2).unwrap_or(0),
            y: 0,
            width: u32::try_from(side).unwrap_or(CROP_SCALE),
            height: CROP_SCALE,
        }
    } else {
        let side = (width * scale / height).clamp(1, scale);
        Crop {
            x: 0,
            y: u32::try_from((scale - side) / 2).unwrap_or(0),
            width: CROP_SCALE,
            height: u32::try_from(side).unwrap_or(CROP_SCALE),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::tests::{date, on, text as date_text};
    use crate::tree::people::tests::new_tree;

    fn named(given: &str, surname: &str) -> NameFields {
        NameFields {
            given: given.into(),
            surname: surname.into(),
            ..NameFields::default()
        }
    }

    #[test]
    fn clips_long_texts_and_paths() {
        assert_eq!(clip("  абв  ", 10), "абв");
        assert_eq!(clip("абвгд", 3), "абв");
        let long: Vec<String> = (1..=12).map(|n| format!("p{n}")).collect();
        let cleaned = clean_path(&long.join(", "));
        assert_eq!(cleaned.split(", ").count(), MAX_PATH_PARTS);
        assert!(cleaned.starts_with("p1 / p2 / p3, p4"));
        assert_eq!(clean_path(" , Баня, , България "), "Баня, България");
    }

    #[test]
    fn middle_squares() {
        assert_eq!(
            middle_square(400, 200),
            Crop {
                x: 2500,
                y: 0,
                width: 5000,
                height: 10_000
            }
        );
        assert_eq!(
            middle_square(100, 400),
            Crop {
                x: 0,
                y: 3750,
                width: 10_000,
                height: 2500
            }
        );
        assert_eq!(middle_square(300, 300), Crop::FULL);
    }

    #[test]
    fn writes_people_families_sources_and_places() {
        let (_dir, mut tree) = new_tree();
        let mut birth = XEvent::new(EventKind::Birth);
        birth.date = Some(date(DateKind::Plain, on(1890, 3, 5)));
        birth.place = Some(XPlace {
            path: "с. Баня, обл. Пловдив, България".into(),
            latitude: Some(42.5),
            longitude: Some(24.8),
        });
        birth.citations.push(XCitation {
            source: 0,
            page: "с. 12".into(),
            reliability: Some(9),
            ..XCitation::default()
        });
        let mut death = XEvent::new(EventKind::Death);
        death.date = Some(date_text("през войната"));
        death.place = Some(XPlace {
            path: "Баня, Пловдив, България".into(),
            ..XPlace::default()
        });
        let ivan = XPerson {
            sex: Sex::Male,
            name: named("Иван", "Петров"),
            other_names: vec![XName {
                kind: OtherNameKind::Latin,
                name: named("Ivan", "Petrov"),
                date: None,
                citations: Vec::new(),
            }],
            events: vec![birth, death],
            note: "<p>Бележка</p>".into(),
            ..XPerson::default()
        };
        let maria = XPerson {
            sex: Sex::Female,
            name: named("Мария", &"я".repeat(300)),
            ..XPerson::default()
        };
        let child = XPerson {
            name: named("Петър", "Иванов"),
            ..XPerson::default()
        };
        let mut marriage = XEvent::new(EventKind::ChurchMarriage);
        marriage.date = Some(date(DateKind::Plain, on(1912, 1, 1)));
        // A person-only kind in a couple becomes "other".
        let odd = XEvent::new(EventKind::Residence);
        let data = TreeData {
            people: vec![ivan, maria, child],
            families: vec![
                XFamily {
                    kind: FamilyKind::Marriage,
                    partner1: Some(0),
                    partner2: Some(1),
                    children: vec![
                        XChild {
                            person: 2,
                            relation1: ChildRelation::Biological,
                            relation2: ChildRelation::Adopted,
                        },
                        // Twice and a missing person: skipped.
                        XChild {
                            person: 2,
                            relation1: ChildRelation::Biological,
                            relation2: ChildRelation::Biological,
                        },
                        XChild {
                            person: 99,
                            relation1: ChildRelation::Biological,
                            relation2: ChildRelation::Biological,
                        },
                    ],
                    events: vec![marriage, odd],
                    ..XFamily::default()
                },
                // No partners and one child: not allowed, skipped.
                XFamily {
                    children: vec![XChild {
                        person: 2,
                        relation1: ChildRelation::Biological,
                        relation2: ChildRelation::Biological,
                    }],
                    ..XFamily::default()
                },
            ],
            sources: vec![XSource {
                title: "Регистър".into(),
                repository: Some(0),
                ..XSource::default()
            }],
            repositories: vec![XRepository {
                name: "ДА Пловдив".into(),
                ..XRepository::default()
            }],
            media: Vec::new(),
        };
        let counts = tree.write_data(&data).unwrap();
        assert_eq!(
            counts,
            WriteCounts {
                people: 3,
                families: 1,
                places: 3,
                sources: 1,
                repositories: 1,
                media: 0,
            }
        );
        assert!(!tree.has_changes(), "the import is not an undo step");
        assert_eq!(tree.history_state(), Default::default());

        let people = tree.list_people().unwrap();
        let ivan = people.iter().find(|p| p.name.given == "Иван").unwrap();
        let person = tree.get_person(ivan.id).unwrap();
        assert_eq!(person.data.other_names[0].name.given, "Ivan");
        assert_eq!(person.data.events.len(), 2);
        assert_eq!(person.data.events[0].citations[0].reliability, Some(3));
        assert_eq!(person.data.note, "<p>Бележка</p>");
        let places = tree.list_places().unwrap();
        let banya = places.iter().find(|p| p.name == "Баня").unwrap();
        let banya = tree.get_place(banya.id).unwrap();
        assert_eq!(banya.data.latitude, Some(42.5));
        assert_eq!(banya.data.kind.as_str(), "village");

        let maria = people.iter().find(|p| p.name.given == "Мария").unwrap();
        assert_eq!(maria.name.surname.chars().count(), MAX_FIELD_CHARS);

        let family = tree.person_family(ivan.id).unwrap();
        assert_eq!(family.couples.len(), 1);
        let couple = tree.get_family(family.couples[0].id).unwrap();
        assert_eq!(couple.data.children.len(), 1);
        assert_eq!(couple.data.children[0].relation2, ChildRelation::Adopted);
        assert_eq!(couple.data.events.len(), 2);
        assert_eq!(couple.data.events[1].kind, EventKind::Other);
        assert_eq!(couple.data.events[1].custom_kind, "residence");
    }
}
