//! People and their names (spec 5.1 and 5.2).
//!
//! Every person has one main name and any number of other names (birth, married, …).
//! All changes go through the undo history (`history.rs`).

use super::history::{Action, ChangeLabel, Edit};
use super::{TreeFile, now_millis};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Longest value of a name field, in characters.
pub const MAX_FIELD_CHARS: usize = 200;

/// An enum stored as text. The same text is used in the database and in JSON.
macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        pub enum $name {
            $(#[serde(rename = $text)] $variant),+
        }

        impl $name {
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }

            pub fn parse(text: &str) -> AppResult<Self> {
                match text {
                    $($text => Ok(Self::$variant),)+
                    other => Err(AppError::new(
                        ErrorCode::Database,
                        format!("unknown {} {other:?}", stringify!($name)),
                    )),
                }
            }
        }

        impl From<$name> for Value {
            fn from(value: $name) -> Value {
                Value::Text(value.as_str().to_string())
            }
        }
    };
}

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

const MAIN_KIND: &str = "main";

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

const NAME_COLUMNS: [&str; 7] = [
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
    fn from_row(row: &rusqlite::Row<'_>, first: usize) -> rusqlite::Result<Self> {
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
}

impl PersonData {
    /// Trims the names, checks their length and drops additional names that are empty.
    fn cleaned(self) -> AppResult<Self> {
        let mut other_names = Vec::with_capacity(self.other_names.len());
        for other in self.other_names {
            let name = other.name.cleaned()?;
            if !name.is_empty() {
                other_names.push(OtherName { name, ..other });
            }
        }
        Ok(Self {
            name: self.name.cleaned()?,
            other_names,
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
    pub updated_at: i64,
}

/// Whether a person counts as deceased (spec 5.1). Events join in with step 1.3.
fn is_deceased(living: LivingStatus) -> bool {
    living == LivingStatus::Deceased
}

impl TreeFile {
    pub fn list_people(&self) -> AppResult<Vec<PersonSummary>> {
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

        // LEFT JOIN, so a person whose main name is missing (which should not happen)
        // still shows up instead of hiding in the file.
        let name_columns: Vec<String> = NAME_COLUMNS
            .iter()
            .map(|column| format!("coalesce(n.{column}, '')"))
            .collect();
        let mut stmt = self.conn.prepare(&format!(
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

        let mut people = Vec::new();
        for row in rows {
            let (id, sex, living, updated_at, name) = row?;
            people.push(PersonSummary {
                id,
                sex: Sex::parse(&sex)?,
                deceased: is_deceased(LivingStatus::parse(&living)?),
                name,
                other_names: other_names.remove(&id).unwrap_or_default(),
                updated_at,
            });
        }
        Ok(people)
    }

    pub fn get_person(&self, id: i64) -> AppResult<Person> {
        let (sex, living, updated_at) = self
            .conn
            .query_row(
                "SELECT sex, living, updated_at FROM person WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| person_missing(id))?;

        let mut name = NameFields::default();
        let mut other_names = Vec::new();
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, kind, {} FROM person_name WHERE person_id = ?1 ORDER BY id",
            NAME_COLUMNS.join(", ")
        ))?;
        let rows = stmt.query_map([id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                NameFields::from_row(row, 2)?,
            ))
        })?;
        for row in rows {
            let (name_id, kind, fields) = row?;
            if kind == MAIN_KIND {
                name = fields;
            } else {
                other_names.push(OtherName {
                    id: Some(name_id),
                    kind: OtherNameKind::parse(&kind)?,
                    name: fields,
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
            },
            updated_at,
        })
    }

    /// Adds a person and returns the new id.
    pub fn create_person(&mut self, data: PersonData) -> AppResult<i64> {
        let data = data.cleaned()?;
        let label = ChangeLabel::new(Action::AddPerson, data.name.short());
        self.edit(label, |edit| insert_person(edit, &data, now()))
    }

    /// Saves the edit form. Additional names without an id are added, the ones missing
    /// from `data` are deleted.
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
                &[("sex", data.sex.into()), ("living", data.living.into())],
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
            match main_id {
                Some(main_id) => edit.update("person_name", main_id, &data.name.values())?,
                None => {
                    insert_name(edit, id, MAIN_KIND, &data.name)?;
                }
            }

            for other in &data.other_names {
                match other.id {
                    Some(name_id) if old_other_ids.contains(&name_id) => {
                        let mut values = other.name.values();
                        values.push(("kind", other.kind.into()));
                        edit.update("person_name", name_id, &values)?;
                    }
                    Some(name_id) => {
                        return Err(AppError::new(
                            ErrorCode::RecordNotFound,
                            format!("name {name_id} does not belong to person {id}"),
                        ));
                    }
                    None => {
                        insert_name(edit, id, other.kind.as_str(), &other.name)?;
                    }
                }
            }
            for name_id in old_other_ids {
                if !data
                    .other_names
                    .iter()
                    .any(|other| other.id == Some(name_id))
                {
                    edit.delete("person_name", name_id)?;
                }
            }

            if edit.has_changes() {
                edit.update("person", id, &[("updated_at", now().into())])?;
            }
            Ok(())
        })
    }

    pub fn delete_person(&mut self, id: i64) -> AppResult<()> {
        let subject = self.get_person(id)?.data.name.short();
        self.edit(ChangeLabel::new(Action::DeletePerson, subject), |edit| {
            for (name_id, _) in name_ids(edit.conn(), id)? {
                edit.delete("person_name", name_id)?;
            }
            edit.delete("person", id)
        })
    }
}

/// Inserts a (cleaned) person with all names and returns the id.
pub(super) fn insert_person(edit: &mut Edit<'_>, data: &PersonData, now: i64) -> AppResult<i64> {
    let id = edit.insert(
        "person",
        &[
            ("sex", data.sex.into()),
            ("living", data.living.into()),
            ("created_at", now.into()),
            ("updated_at", now.into()),
        ],
    )?;
    insert_name(edit, id, MAIN_KIND, &data.name)?;
    for other in &data.other_names {
        insert_name(edit, id, other.kind.as_str(), &other.name)?;
    }
    Ok(id)
}

fn insert_name(
    edit: &mut Edit<'_>,
    person_id: i64,
    kind: &str,
    name: &NameFields,
) -> AppResult<i64> {
    let mut values = name.values();
    values.push(("person_id", person_id.into()));
    values.push(("kind", Value::Text(kind.to_string())));
    edit.insert("person_name", &values)
}

fn person_exists(conn: &Connection, id: i64) -> AppResult<bool> {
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

fn person_missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("person {id} does not exist"),
    )
}

pub(super) fn now() -> i64 {
    i64::try_from(now_millis()).unwrap_or(i64::MAX)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::tree::TREE_EXTENSION;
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
        }
    }

    fn other(kind: OtherNameKind, given: &str, surname: &str) -> OtherName {
        OtherName {
            id: None,
            kind,
            name: name(given, surname),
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
}
