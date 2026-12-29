//! Repositories, sources and citations (spec 5.9).
//!
//! A citation points from one record (a person, one of their names, an event or a
//! couple) to a source. Citations are saved together with that record, in its undo
//! step. A source typed by title in a citation that does not exist yet is created in
//! the same step, like a new place in an event.

use super::dates::{DateValue, date_from_column, date_values};
use super::duplicates::{DuplicateKind, forget_not_duplicates};
use super::events::EventKind;
use super::history::{Action, ChangeLabel, Edit};
use super::media::{MediaOwner, unlink_all};
use super::people::{NameFields, main_name};
use super::tasks::{TaskLink, forget_in_tasks};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Longest formatted note (HTML), in characters.
pub const MAX_NOTE_CHARS: usize = 100_000;

/// Longest short text of a citation (page, note) or of a source (title, author, …).
pub const MAX_DETAIL_CHARS: usize = 1000;

/// Highest reliability (GEDCOM QUAY 3: a primary source).
pub const MAX_RELIABILITY: u8 = 3;

/// A record chosen from a list, or a new one typed by its name or title (created on
/// save): `{"id": 3}` or `{"new": "Църковен регистър"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NamedRef {
    Id(i64),
    New(String),
}

/// Trims a formatted note and checks its length.
pub(super) fn cleaned_note(note: &str) -> AppResult<String> {
    trimmed_text(note, MAX_NOTE_CHARS, "note")
}

/// A citation as the edit forms send and get it. `id` is None until it is saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CitationData {
    #[serde(default)]
    pub id: Option<i64>,
    pub source: NamedRef,
    /// Page or other details.
    #[serde(default)]
    pub page: String,
    #[serde(default)]
    pub date: Option<DateValue>,
    /// 0 unreliable … 3 primary; None when not given.
    #[serde(default)]
    pub reliability: Option<u8>,
    #[serde(default)]
    pub note: String,
}

impl CitationData {
    pub(super) fn cleaned(self) -> AppResult<Self> {
        let source = match self.source {
            NamedRef::New(title) => {
                let title = trimmed_text(&title, MAX_DETAIL_CHARS, "source title")?;
                if title.is_empty() {
                    return Err(invalid("a citation needs a source"));
                }
                NamedRef::New(title)
            }
            existing => existing,
        };
        if self
            .reliability
            .is_some_and(|value| value > MAX_RELIABILITY)
        {
            return Err(invalid("reliability is 0 to 3"));
        }
        Ok(Self {
            source,
            page: trimmed_text(&self.page, MAX_DETAIL_CHARS, "page")?,
            date: self.date.map(DateValue::cleaned).transpose()?.flatten(),
            note: trimmed_text(&self.note, MAX_DETAIL_CHARS, "citation note")?,
            ..self
        })
    }
}

/// Cleans a list of citations.
pub(super) fn cleaned_citations(citations: Vec<CitationData>) -> AppResult<Vec<CitationData>> {
    citations.into_iter().map(CitationData::cleaned).collect()
}

/// The record a citation belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum CitationOwner {
    Person(i64),
    Name(i64),
    Event(i64),
    Family(i64),
}

impl CitationOwner {
    fn column(self) -> &'static str {
        match self {
            Self::Person(_) => "person_id",
            Self::Name(_) => "name_id",
            Self::Event(_) => "event_id",
            Self::Family(_) => "family_id",
        }
    }

    fn id(self) -> i64 {
        match self {
            Self::Person(id) | Self::Name(id) | Self::Event(id) | Self::Family(id) => id,
        }
    }
}

/// The citations of a record, in the order they were added.
pub(super) fn owner_citations(
    conn: &Connection,
    owner: CitationOwner,
) -> AppResult<Vec<CitationData>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id, source_id, page, date, reliability, note FROM citation
         WHERE {} = ?1 ORDER BY id",
        owner.column()
    ))?;
    let rows = stmt.query_map([owner.id()], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<u8>>(4)?,
            row.get::<_, String>(5)?,
        ))
    })?;
    let mut citations = Vec::new();
    for row in rows {
        let (id, source, page, date, reliability, note) = row?;
        citations.push(CitationData {
            id: Some(id),
            source: NamedRef::Id(source),
            page,
            date: date_from_column(date)?,
            reliability,
            note,
        });
    }
    Ok(citations)
}

/// Makes the saved citations of a record match `citations` (cleaned).
pub(super) fn save_citations(
    edit: &mut Edit<'_>,
    owner: CitationOwner,
    citations: &[CitationData],
) -> AppResult<()> {
    let existing = citation_ids(edit.conn(), owner)?;
    edit.sync(
        "citation",
        &existing,
        citations,
        |citation| citation.id,
        |edit, citation| {
            let source = resolve_source(edit, &citation.source)?;
            let [date, date_sort] = date_values(citation.date.as_ref())?;
            let mut values = vec![
                ("source_id", source.into()),
                ("person_id", Value::Null),
                ("name_id", Value::Null),
                ("event_id", Value::Null),
                ("family_id", Value::Null),
                ("page", Value::Text(citation.page.clone())),
                ("date", date),
                ("date_sort", date_sort),
                ("reliability", citation.reliability.map(i64::from).into()),
                ("note", Value::Text(citation.note.clone())),
            ];
            for value in &mut values {
                if value.0 == owner.column() {
                    value.1 = owner.id().into();
                }
            }
            Ok(values)
        },
    )?;
    Ok(())
}

fn citation_ids(conn: &Connection, owner: CitationOwner) -> AppResult<Vec<i64>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id FROM citation WHERE {} = ?1 ORDER BY id",
        owner.column()
    ))?;
    let rows = stmt.query_map([owner.id()], |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The source of a citation: one that exists, or the one with this title (ignoring
/// case), created if there is none.
fn resolve_source(edit: &mut Edit<'_>, source: &NamedRef) -> AppResult<i64> {
    match source {
        NamedRef::Id(id) => {
            if !exists(edit.conn(), "source", *id)? {
                return Err(missing("source", *id));
            }
            Ok(*id)
        }
        NamedRef::New(title) => {
            if let Some(id) = find_by_name(edit.conn(), "source", "title", title)? {
                return Ok(id);
            }
            insert_source(edit, &[("title", Value::Text(title.clone()))])
        }
    }
}

fn insert_source(edit: &mut Edit<'_>, values: &[(&'static str, Value)]) -> AppResult<i64> {
    let id = edit.insert("source", values)?;
    forget_not_duplicates(edit, DuplicateKind::Source, id)?;
    Ok(id)
}

/// The repository of a source: one that exists, or the one with this name, created if
/// there is none.
fn resolve_repository(edit: &mut Edit<'_>, repository: &NamedRef) -> AppResult<i64> {
    match repository {
        NamedRef::Id(id) => {
            if !exists(edit.conn(), "repository", *id)? {
                return Err(missing("repository", *id));
            }
            Ok(*id)
        }
        NamedRef::New(name) => {
            if let Some(id) = find_by_name(edit.conn(), "repository", "name", name)? {
                return Ok(id);
            }
            edit.insert("repository", &[("name", Value::Text(name.clone()))])
        }
    }
}

fn find_by_name(
    conn: &Connection,
    table: &str,
    column: &str,
    name: &str,
) -> AppResult<Option<i64>> {
    let wanted = name.to_lowercase();
    let mut stmt = conn.prepare_cached(&format!("SELECT id, {column} FROM {table} ORDER BY id"))?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (id, text) = row?;
        if text.to_lowercase() == wanted {
            return Ok(Some(id));
        }
    }
    Ok(None)
}

fn exists(conn: &Connection, table: &str, id: i64) -> AppResult<bool> {
    Ok(conn
        .prepare_cached(&format!("SELECT 1 FROM {table} WHERE id = ?1"))?
        .query_row([id], |_| Ok(()))
        .optional()?
        .is_some())
}

fn missing(table: &str, id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("{table} {id} does not exist"),
    )
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

// ---------------------------------------------------------------------------------
// Sources

/// Everything the source form changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceData {
    pub title: String,
    #[serde(default)]
    pub author: String,
    /// Description or edition.
    #[serde(default)]
    pub publication: String,
    #[serde(default)]
    pub repository: Option<NamedRef>,
    #[serde(default)]
    pub note: String,
}

impl SourceData {
    fn cleaned(self) -> AppResult<Self> {
        let title = trimmed_text(&self.title, MAX_DETAIL_CHARS, "source title")?;
        if title.is_empty() {
            return Err(invalid("a source needs a title"));
        }
        let repository = match self.repository {
            Some(NamedRef::New(name)) => {
                let name = trimmed_text(&name, MAX_DETAIL_CHARS, "repository name")?;
                (!name.is_empty()).then_some(NamedRef::New(name))
            }
            other => other,
        };
        Ok(Self {
            title,
            author: trimmed_text(&self.author, MAX_DETAIL_CHARS, "author")?,
            publication: trimmed_text(&self.publication, MAX_DETAIL_CHARS, "publication")?,
            repository,
            note: cleaned_note(&self.note)?,
        })
    }
}

/// What a citation is about, for "used in" lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CitedRecord {
    Person,
    Name,
    Event,
    Family,
}

/// A citation of a source, as the source form lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CitationUse {
    pub citation_id: i64,
    pub page: String,
    pub date: Option<DateValue>,
    pub reliability: Option<u8>,
    pub record: CitedRecord,
    /// The person whose profile shows the citation (for a couple: the first partner).
    pub person_id: Option<i64>,
    /// The main name of the person, or of each partner of the couple.
    pub names: Vec<NameFields>,
    /// For a cited name: the name itself and its kind ("main", "birth", …).
    pub name: Option<NameFields>,
    pub name_kind: Option<String>,
    /// For a cited event: its kind and date.
    pub event_kind: Option<EventKind>,
    pub event_custom_kind: String,
    pub event_both_rites: bool,
    pub event_date: Option<DateValue>,
}

/// A source as the source form gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: i64,
    #[serde(flatten)]
    pub data: SourceData,
    pub usage: Vec<CitationUse>,
}

/// A source in the list of sources and in the suggestions of a citation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSummary {
    pub id: i64,
    pub title: String,
    pub author: String,
    pub publication: String,
    pub repository_id: Option<i64>,
    pub citation_count: i64,
}

// ---------------------------------------------------------------------------------
// Repositories

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryData {
    pub name: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub note: String,
}

impl RepositoryData {
    fn cleaned(self) -> AppResult<Self> {
        let name = trimmed_text(&self.name, MAX_DETAIL_CHARS, "repository name")?;
        if name.is_empty() {
            return Err(invalid("a repository needs a name"));
        }
        Ok(Self {
            name,
            address: trimmed_text(&self.address, MAX_DETAIL_CHARS, "address")?,
            note: cleaned_note(&self.note)?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositorySummary {
    pub id: i64,
    pub name: String,
    pub address: String,
    pub source_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub id: i64,
    #[serde(flatten)]
    pub data: RepositoryData,
    /// The ids of its sources, by title.
    pub sources: Vec<i64>,
}

impl TreeFile {
    pub fn list_sources(&self) -> AppResult<Vec<SourceSummary>> {
        let counts = counts(
            &self.conn,
            "SELECT source_id, count(*) FROM citation GROUP BY source_id",
        )?;
        let mut stmt = self.conn.prepare(
            "SELECT id, title, author, publication, repository_id FROM source ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(SourceSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                author: row.get(2)?,
                publication: row.get(3)?,
                repository_id: row.get(4)?,
                citation_count: 0,
            })
        })?;
        let mut sources = Vec::new();
        for row in rows {
            let mut source = row?;
            source.citation_count = counts.get(&source.id).copied().unwrap_or(0);
            sources.push(source);
        }
        Ok(sources)
    }

    pub fn get_source(&self, id: i64) -> AppResult<Source> {
        let conn = &self.conn;
        let data = conn
            .query_row(
                "SELECT title, author, publication, repository_id, note FROM source WHERE id = ?1",
                [id],
                |row| {
                    Ok(SourceData {
                        title: row.get(0)?,
                        author: row.get(1)?,
                        publication: row.get(2)?,
                        repository: row.get::<_, Option<i64>>(3)?.map(NamedRef::Id),
                        note: row.get(4)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| missing("source", id))?;
        Ok(Source {
            id,
            data,
            usage: source_usage(conn, id)?,
        })
    }

    pub fn create_source(&mut self, data: SourceData) -> AppResult<i64> {
        let data = data.cleaned()?;
        self.edit(
            ChangeLabel::new(Action::AddSource, data.title.clone()),
            |edit| {
                let values = source_values(edit, &data)?;
                insert_source(edit, &values)
            },
        )
    }

    pub fn update_source(&mut self, id: i64, data: SourceData) -> AppResult<()> {
        let data = data.cleaned()?;
        self.edit(
            ChangeLabel::new(Action::EditSource, data.title.clone()),
            |edit| {
                if !exists(edit.conn(), "source", id)? {
                    return Err(missing("source", id));
                }
                let values = source_values(edit, &data)?;
                edit.update("source", id, &values)
            },
        )
    }

    /// Deletes a source that no citation uses.
    pub fn delete_source(&mut self, id: i64) -> AppResult<()> {
        let title = self.get_source(id)?.data.title;
        self.edit(ChangeLabel::new(Action::DeleteSource, title), |edit| {
            let used: i64 = edit.conn().query_row(
                "SELECT count(*) FROM citation WHERE source_id = ?1",
                [id],
                |row| row.get(0),
            )?;
            if used > 0 {
                return Err(AppError::new(
                    ErrorCode::RecordInUse,
                    format!("source {id} is cited {used} times"),
                ));
            }
            unlink_all(edit, MediaOwner::Source(id))?;
            forget_in_tasks(edit, TaskLink::Source, id)?;
            forget_not_duplicates(edit, DuplicateKind::Source, id)?;
            edit.delete("source", id)
        })
    }

    pub fn list_repositories(&self) -> AppResult<Vec<RepositorySummary>> {
        let counts = counts(
            &self.conn,
            "SELECT repository_id, count(*) FROM source WHERE repository_id IS NOT NULL
             GROUP BY repository_id",
        )?;
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, address FROM repository ORDER BY id")?;
        let rows = stmt.query_map([], |row| {
            Ok(RepositorySummary {
                id: row.get(0)?,
                name: row.get(1)?,
                address: row.get(2)?,
                source_count: 0,
            })
        })?;
        let mut repositories = Vec::new();
        for row in rows {
            let mut repository = row?;
            repository.source_count = counts.get(&repository.id).copied().unwrap_or(0);
            repositories.push(repository);
        }
        Ok(repositories)
    }

    pub fn get_repository(&self, id: i64) -> AppResult<Repository> {
        let data = self
            .conn
            .query_row(
                "SELECT name, address, note FROM repository WHERE id = ?1",
                [id],
                |row| {
                    Ok(RepositoryData {
                        name: row.get(0)?,
                        address: row.get(1)?,
                        note: row.get(2)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| missing("repository", id))?;
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM source WHERE repository_id = ?1 ORDER BY title, id")?;
        let sources = stmt
            .query_map([id], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        Ok(Repository { id, data, sources })
    }

    pub fn create_repository(&mut self, data: RepositoryData) -> AppResult<i64> {
        let data = data.cleaned()?;
        self.edit(
            ChangeLabel::new(Action::AddRepository, data.name.clone()),
            |edit| edit.insert("repository", &repository_values(&data)),
        )
    }

    pub fn update_repository(&mut self, id: i64, data: RepositoryData) -> AppResult<()> {
        let data = data.cleaned()?;
        self.edit(
            ChangeLabel::new(Action::EditRepository, data.name.clone()),
            |edit| {
                if !exists(edit.conn(), "repository", id)? {
                    return Err(missing("repository", id));
                }
                edit.update("repository", id, &repository_values(&data))
            },
        )
    }

    /// Deletes a repository that holds no sources.
    pub fn delete_repository(&mut self, id: i64) -> AppResult<()> {
        let name = self.get_repository(id)?.data.name;
        self.edit(ChangeLabel::new(Action::DeleteRepository, name), |edit| {
            let used: i64 = edit.conn().query_row(
                "SELECT count(*) FROM source WHERE repository_id = ?1",
                [id],
                |row| row.get(0),
            )?;
            if used > 0 {
                return Err(AppError::new(
                    ErrorCode::RecordInUse,
                    format!("repository {id} holds {used} sources"),
                ));
            }
            edit.delete("repository", id)
        })
    }
}

fn counts(conn: &Connection, sql: &str) -> AppResult<HashMap<i64, i64>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn source_values(edit: &mut Edit<'_>, data: &SourceData) -> AppResult<Vec<(&'static str, Value)>> {
    let repository = match &data.repository {
        Some(repository) => Some(resolve_repository(edit, repository)?),
        None => None,
    };
    Ok(vec![
        ("title", Value::Text(data.title.clone())),
        ("author", Value::Text(data.author.clone())),
        ("publication", Value::Text(data.publication.clone())),
        ("repository_id", repository.into()),
        ("note", Value::Text(data.note.clone())),
    ])
}

fn repository_values(data: &RepositoryData) -> Vec<(&'static str, Value)> {
    vec![
        ("name", Value::Text(data.name.clone())),
        ("address", Value::Text(data.address.clone())),
        ("note", Value::Text(data.note.clone())),
    ]
}

/// Every citation of a source, with what it is about.
fn source_usage(conn: &Connection, source: i64) -> AppResult<Vec<CitationUse>> {
    let mut stmt = conn.prepare(
        "SELECT id, page, date, reliability, person_id, name_id, event_id, family_id
         FROM citation WHERE source_id = ?1 ORDER BY id",
    )?;
    let rows = stmt.query_map([source], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<u8>>(3)?,
            [
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<i64>>(6)?,
                row.get::<_, Option<i64>>(7)?,
            ],
        ))
    })?;
    let mut usage = Vec::new();
    for row in rows {
        let (citation_id, page, date, reliability, owners) = row?;
        let mut used = CitationUse {
            citation_id,
            page,
            date: date_from_column(date)?,
            reliability,
            record: CitedRecord::Person,
            person_id: None,
            names: Vec::new(),
            name: None,
            name_kind: None,
            event_kind: None,
            event_custom_kind: String::new(),
            event_both_rites: false,
            event_date: None,
        };
        match owners {
            [Some(person), ..] => {
                used.person_id = Some(person);
                used.names = vec![main_name(conn, person)?];
            }
            [_, Some(name_id), ..] => {
                used.record = CitedRecord::Name;
                let (person, kind) = conn.query_row(
                    "SELECT person_id, kind FROM person_name WHERE id = ?1",
                    [name_id],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
                )?;
                used.person_id = Some(person);
                used.names = vec![main_name(conn, person)?];
                used.name = Some(name_fields(conn, name_id)?);
                used.name_kind = Some(kind);
            }
            [_, _, Some(event), _] => {
                used.record = CitedRecord::Event;
                let (person, family, kind, custom_kind, date, both_rites) = conn.query_row(
                    "SELECT person_id, family_id, kind, custom_kind, date, both_rites FROM event WHERE id = ?1",
                    [event],
                    |row| {
                        Ok((
                            row.get::<_, Option<i64>>(0)?,
                            row.get::<_, Option<i64>>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, Option<String>>(4)?,
row.get::<_, bool>(5)?,
                        ))
                    },
                )?;
                used.event_kind = Some(EventKind::parse(&kind)?);
                used.event_custom_kind = custom_kind;
                used.event_both_rites = both_rites;
                used.event_date = date_from_column(date)?;
                match (person, family) {
                    (Some(person), _) => {
                        used.person_id = Some(person);
                        used.names = vec![main_name(conn, person)?];
                    }
                    (None, Some(family)) => fill_partners(conn, &mut used, family)?,
                    (None, None) => {}
                }
            }
            [_, _, _, Some(family)] => {
                used.record = CitedRecord::Family;
                fill_partners(conn, &mut used, family)?;
            }
            _ => {}
        }
        usage.push(used);
    }
    Ok(usage)
}

fn fill_partners(conn: &Connection, used: &mut CitationUse, family: i64) -> AppResult<()> {
    let partners: [Option<i64>; 2] = conn.query_row(
        "SELECT partner1_id, partner2_id FROM family WHERE id = ?1",
        [family],
        |row| Ok([row.get(0)?, row.get(1)?]),
    )?;
    let partners: Vec<i64> = partners.into_iter().flatten().collect();
    used.person_id = partners.first().copied();
    used.names = partners
        .into_iter()
        .map(|partner| main_name(conn, partner))
        .collect::<AppResult<_>>()?;
    Ok(())
}

fn name_fields(conn: &Connection, name_id: i64) -> AppResult<NameFields> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {} FROM person_name WHERE id = ?1",
        super::people::NAME_COLUMNS.join(", ")
    ))?;
    Ok(stmt.query_row([name_id], |row| NameFields::from_row(row, 0))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, year};
    use crate::tree::events::EventData;
    use crate::tree::families::{NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::people::{OtherName, OtherNameKind};
    use crate::tree::places::PlaceKind;
    use crate::tree::places::tests::place;

    fn cite(source: NamedRef, page: &str) -> CitationData {
        CitationData {
            id: None,
            source,
            page: page.into(),
            date: None,
            reliability: None,
            note: String::new(),
        }
    }

    fn new_source(title: &str, page: &str) -> CitationData {
        cite(NamedRef::New(title.into()), page)
    }

    fn birth(citations: Vec<CitationData>) -> EventData {
        EventData {
            date: Some(date(DateKind::Plain, year(1890))),
            citations,
            ..EventData::new(EventKind::Birth)
        }
    }

    fn count(tree: &TreeFile, table: &str) -> i64 {
        tree.conn
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    fn source_data(title: &str) -> SourceData {
        SourceData {
            title: title.into(),
            author: String::new(),
            publication: String::new(),
            repository: None,
            note: String::new(),
        }
    }

    #[test]
    fn a_citation_on_an_event_is_seen_from_the_person_and_from_the_source() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "Петров");
        let mut citation = new_source("Регистър за ражданията, Баня", "с. 12, № 34");
        citation.reliability = Some(3);
        citation.date = Some(date(DateKind::Plain, year(1890)));
        citation.note = "  кръстник Петко ".into();
        data.events = vec![birth(vec![citation])];
        let ivan = tree.create_person(data).unwrap();

        // From the person (the profile reads this).
        let saved = tree.get_person(ivan).unwrap().data.events[0].citations[0].clone();
        assert_eq!(saved.page, "с. 12, № 34");
        assert_eq!(saved.reliability, Some(3));
        assert_eq!(saved.note, "кръстник Петко");
        let NamedRef::Id(source) = saved.source else {
            panic!("{:?}", saved.source)
        };

        // From the source.
        let sources = tree.list_sources().unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].title, "Регистър за ражданията, Баня");
        assert_eq!(sources[0].citation_count, 1);
        let usage = tree.get_source(source).unwrap().usage;
        assert_eq!(usage.len(), 1);
        assert_eq!(usage[0].record, CitedRecord::Event);
        assert_eq!(usage[0].person_id, Some(ivan));
        assert_eq!(usage[0].names[0].given, "Иван");
        assert_eq!(usage[0].event_kind, Some(EventKind::Birth));
        assert_eq!(usage[0].event_date, Some(date(DateKind::Plain, year(1890))));
        assert_eq!(usage[0].page, "с. 12, № 34");

        // One undo takes back the person, the citation and the new source.
        tree.undo().unwrap();
        assert_eq!(count(&tree, "source"), 0);
        assert_eq!(count(&tree, "citation"), 0);
    }

    #[test]
    fn a_typed_source_title_reuses_an_existing_source() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "");
        data.citations = vec![new_source("Църковен регистър", "1")];
        data.name_citations = vec![new_source("  ЦЪРКОВЕН регистър ", "2")];
        tree.create_person(data).unwrap();
        assert_eq!(count(&tree, "source"), 1);
        assert_eq!(count(&tree, "citation"), 2);
    }

    #[test]
    fn people_names_events_and_couples_keep_their_citations() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Мария", "Петрова");
        data.citations = vec![new_source("Семейна Библия", "")];
        data.name_citations = vec![new_source("Акт за раждане", "№ 5")];
        data.other_names = vec![OtherName {
            id: None,
            kind: OtherNameKind::Birth,
            name: person("Мария", "Иванова").name,
            date: None,
            citations: vec![new_source("Акт за брак", "№ 9")],
        }];
        data.events = vec![birth(vec![new_source("Акт за раждане", "№ 5")])];
        let maria = tree.create_person(data).unwrap();
        let saved = tree.get_person(maria).unwrap();
        assert_eq!(saved.data.citations.len(), 1);
        assert_eq!(saved.data.name_citations[0].page, "№ 5");
        assert_eq!(saved.data.other_names[0].citations[0].page, "№ 9");
        assert_eq!(saved.data.events[0].citations.len(), 1);
        assert_eq!(count(&tree, "source"), 3);

        let usage_kinds: Vec<CitedRecord> = tree
            .list_sources()
            .unwrap()
            .iter()
            .flat_map(|s| tree.get_source(s.id).unwrap().usage)
            .map(|u| u.record)
            .collect();
        assert!(usage_kinds.contains(&CitedRecord::Person));
        assert!(usage_kinds.contains(&CitedRecord::Name));
        assert!(usage_kinds.contains(&CitedRecord::Event));

        // Removing the other name and the event removes their citations.
        let mut changed = saved.data.clone();
        changed.other_names.clear();
        changed.events.clear();
        changed.citations[0].page = "стр. 3".into();
        tree.update_person(maria, changed).unwrap();
        assert_eq!(count(&tree, "citation"), 2);
        assert_eq!(
            tree.get_person(maria).unwrap().data.citations[0].page,
            "стр. 3"
        );

        // A couple's citations.
        let ivan = tree
            .add_relative(
                maria,
                NewRelative {
                    kind: RelativeKind::Partner,
                    person: RelativeRef::New(Box::new(person("Иван", "Петров"))),
                    family_id: None,
                    relation: crate::tree::families::ChildRelation::Biological,
                },
            )
            .unwrap();
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let mut couple = tree.get_family(family).unwrap().data;
        couple.citations = vec![new_source("Акт за брак", "№ 9")];
        couple.note = "<p>Венчани в <strong>Баня</strong></p>".into();
        tree.update_family(family, couple).unwrap();
        let couple = tree.get_family(family).unwrap().data;
        assert_eq!(couple.citations[0].page, "№ 9");
        assert_eq!(couple.note, "<p>Венчани в <strong>Баня</strong></p>");
        let marriage = tree
            .list_sources()
            .unwrap()
            .into_iter()
            .find(|s| s.title == "Акт за брак")
            .unwrap();
        let usage = tree.get_source(marriage.id).unwrap().usage;
        assert_eq!(usage[0].record, CitedRecord::Family);
        let names: Vec<&str> = usage[0].names.iter().map(|n| n.given.as_str()).collect();
        assert_eq!(names, vec!["Мария", "Иван"]);

        // Deleting the people removes every citation; undo brings them back.
        let before = count(&tree, "citation");
        tree.delete_person(maria).unwrap();
        tree.delete_person(ivan).unwrap();
        assert_eq!(count(&tree, "citation"), 0);
        tree.undo().unwrap();
        tree.undo().unwrap();
        assert_eq!(count(&tree, "citation"), before);
    }

    #[test]
    fn refuses_bad_citations() {
        let (_dir, mut tree) = new_tree();
        let code = |tree: &mut TreeFile, citation: CitationData| {
            let mut data = person("Иван", "");
            data.citations = vec![citation];
            tree.create_person(data).unwrap_err().code
        };
        assert_eq!(
            code(&mut tree, new_source("  ", "")),
            ErrorCode::InvalidInput
        );
        let mut too_reliable = new_source("Регистър", "");
        too_reliable.reliability = Some(4);
        assert_eq!(code(&mut tree, too_reliable), ErrorCode::InvalidInput);
        assert_eq!(
            code(&mut tree, cite(NamedRef::Id(77), "")),
            ErrorCode::RecordNotFound
        );
        assert_eq!(count(&tree, "person"), 0);
    }

    #[test]
    fn sources_and_repositories_are_created_edited_and_deleted_only_when_unused() {
        let (_dir, mut tree) = new_tree();
        let mut data = source_data("Регистър за ражданията");
        data.author = "Църква „Св. Никола“".into();
        data.repository = Some(NamedRef::New("ДА Пловдив".into()));
        data.note = "<p>Сканиран</p>".into();
        let register = tree.create_source(data).unwrap();
        let saved = tree.get_source(register).unwrap();
        let Some(NamedRef::Id(archive)) = saved.data.repository else {
            panic!("{:?}", saved.data.repository)
        };
        assert_eq!(
            tree.get_repository(archive).unwrap().data.name,
            "ДА Пловдив"
        );
        assert_eq!(tree.list_repositories().unwrap()[0].source_count, 1);

        // The same repository name is reused.
        let mut other = source_data("Регистър за браковете");
        other.repository = Some(NamedRef::New("да пловдив".into()));
        let marriages = tree.create_source(other).unwrap();
        assert_eq!(tree.list_repositories().unwrap().len(), 1);
        assert_eq!(
            tree.get_repository(archive).unwrap().sources,
            vec![marriages, register]
        );

        // Used things are kept.
        let mut ivan = person("Иван", "");
        ivan.citations = vec![cite(NamedRef::Id(register), "")];
        tree.create_person(ivan).unwrap();
        assert_eq!(
            tree.delete_source(register).unwrap_err().code,
            ErrorCode::RecordInUse
        );
        assert_eq!(
            tree.delete_repository(archive).unwrap_err().code,
            ErrorCode::RecordInUse
        );

        // Unused ones go, and come back with undo.
        let mut moved = tree.get_source(marriages).unwrap().data;
        moved.repository = None;
        tree.update_source(marriages, moved).unwrap();
        tree.delete_source(marriages).unwrap();
        assert_eq!(
            tree.history_state().undo.unwrap().action,
            Action::DeleteSource
        );
        tree.undo().unwrap();
        assert_eq!(
            tree.get_source(marriages).unwrap().data.title,
            "Регистър за браковете"
        );

        let lonely = tree
            .create_repository(RepositoryData {
                name: "Народна библиотека".into(),
                address: "София".into(),
                note: String::new(),
            })
            .unwrap();
        tree.delete_repository(lonely).unwrap();
        assert_eq!(tree.list_repositories().unwrap().len(), 1);

        assert_eq!(
            tree.create_source(source_data(" ")).unwrap_err().code,
            ErrorCode::InvalidInput
        );
        assert_eq!(
            tree.get_source(999).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }

    #[test]
    fn people_events_couples_and_places_keep_their_notes() {
        let (_dir, mut tree) = new_tree();
        let mut data = person("Иван", "");
        data.note = "<p><em>Учител</em> в Баня</p>".into();
        let mut event = birth(Vec::new());
        event.note = "<ul><li>кръстен на 7 март</li></ul>".into();
        data.events = vec![event];
        let ivan = tree.create_person(data).unwrap();
        let saved = tree.get_person(ivan).unwrap().data;
        assert_eq!(saved.note, "<p><em>Учител</em> в Баня</p>");
        assert_eq!(saved.events[0].note, "<ul><li>кръстен на 7 март</li></ul>");

        let mut banya = place("Баня", PlaceKind::Village, None);
        banya.note = "<p>Минерални извори</p>".into();
        let banya = tree.create_place(banya).unwrap();
        assert_eq!(
            tree.get_place(banya).unwrap().data.note,
            "<p>Минерални извори</p>"
        );

        let mut long = person("Петър", "");
        long.note = "я".repeat(MAX_NOTE_CHARS + 1);
        assert_eq!(
            tree.create_person(long).unwrap_err().code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn reads_the_json_the_ui_sends() {
        let citation: CitationData = serde_json::from_str(
            r#"{"id":null,"source":{"new":"Регистър"},"page":"с. 3","date":null,
                "reliability":2,"note":""}"#,
        )
        .unwrap();
        assert_eq!(citation.source, NamedRef::New("Регистър".into()));
        assert_eq!(citation.reliability, Some(2));
        let existing: CitationData = serde_json::from_str(r#"{"source":{"id":4}}"#).unwrap();
        assert_eq!(existing.source, NamedRef::Id(4));
        assert_eq!(existing.page, "");

        let source: SourceData = serde_json::from_str(
            r#"{"title":"Регистър","author":"","publication":"","repository":{"id":2},"note":""}"#,
        )
        .unwrap();
        assert_eq!(source.repository, Some(NamedRef::Id(2)));
    }
}
