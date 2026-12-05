//! Coloured labels for people (spec 5.12).

use super::history::{Action, ChangeLabel, Edit};
use super::people::{main_name, person_exists, person_missing};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Longest label name, in characters.
pub const MAX_LABEL_CHARS: usize = 50;

/// The colours a label can have (Mantine's colour names).
pub const LABEL_COLORS: &[&str] = &[
    "red", "pink", "grape", "violet", "indigo", "blue", "cyan", "teal", "green", "lime", "yellow",
    "orange",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelData {
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub id: i64,
    #[serde(flatten)]
    pub data: LabelData,
    /// How many people have it.
    pub count: i64,
}

fn missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("label {id} does not exist"),
    )
}

fn label_row(conn: &Connection, id: i64) -> AppResult<Option<LabelData>> {
    Ok(conn
        .prepare_cached("SELECT name, color FROM label WHERE id = ?1")?
        .query_row([id], |row| {
            Ok(LabelData {
                name: row.get(0)?,
                color: row.get(1)?,
            })
        })
        .optional()?)
}

/// Trims the name and checks it is new (ignoring case) and the colour is known.
fn cleaned(conn: &Connection, data: LabelData, id: Option<i64>) -> AppResult<LabelData> {
    let name = trimmed_text(&data.name, MAX_LABEL_CHARS, "label name")?;
    if name.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "the label has no name",
        ));
    }
    if !LABEL_COLORS.contains(&data.color.as_str()) {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            format!("unknown label colour {:?}", data.color),
        ));
    }
    let wanted = name.to_lowercase();
    let mut stmt = conn.prepare_cached("SELECT id, name FROM label")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (other, other_name) = row?;
        if Some(other) != id && other_name.to_lowercase() == wanted {
            return Err(AppError::new(
                ErrorCode::AlreadyExists,
                format!("there is already a label {other_name:?}"),
            ));
        }
    }
    Ok(LabelData {
        name,
        color: data.color,
    })
}

/// The labels of a person, by id.
pub(super) fn person_labels(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
    Ok(conn
        .prepare_cached("SELECT label_id FROM person_label WHERE person_id = ?1 ORDER BY label_id")?
        .query_map([person], |row| row.get(0))?
        .collect::<Result<_, _>>()?)
}

/// The labels of everybody (for the people list).
pub(super) fn all_person_labels(conn: &Connection) -> AppResult<HashMap<i64, Vec<i64>>> {
    let mut stmt =
        conn.prepare_cached("SELECT person_id, label_id FROM person_label ORDER BY label_id")?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))?;
    let mut labels: HashMap<i64, Vec<i64>> = HashMap::new();
    for row in rows {
        let (person, label) = row?;
        labels.entry(person).or_default().push(label);
    }
    Ok(labels)
}

fn link_ids(conn: &Connection, column: &str, id: i64) -> AppResult<Vec<(i64, i64)>> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT id, label_id FROM person_label WHERE {column} = ?1 ORDER BY id"
        ))?
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

/// Takes all labels off a person (when the person is deleted).
pub(super) fn remove_person_labels(edit: &mut Edit<'_>, person: i64) -> AppResult<()> {
    for (link, _) in link_ids(edit.conn(), "person_id", person)? {
        edit.delete("person_label", link)?;
    }
    Ok(())
}

impl TreeFile {
    /// Every label with how many people have it, by id (the UI sorts by name).
    pub fn list_labels(&self) -> AppResult<Vec<Label>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT label.id, name, color,
                    (SELECT count(*) FROM person_label WHERE label_id = label.id)
             FROM label ORDER BY label.id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Label {
                id: row.get(0)?,
                data: LabelData {
                    name: row.get(1)?,
                    color: row.get(2)?,
                },
                count: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn create_label(&mut self, data: LabelData) -> AppResult<i64> {
        let data = cleaned(&self.conn, data, None)?;
        self.edit(
            ChangeLabel::new(Action::AddLabel, data.name.clone()),
            |edit| {
                edit.insert(
                    "label",
                    &[
                        ("name", Value::Text(data.name.clone())),
                        ("color", Value::Text(data.color.clone())),
                    ],
                )
            },
        )
    }

    pub fn update_label(&mut self, id: i64, data: LabelData) -> AppResult<()> {
        let old = label_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
        let data = cleaned(&self.conn, data, Some(id))?;
        if data == old {
            return Ok(());
        }
        self.edit(
            ChangeLabel::new(Action::EditLabel, data.name.clone()),
            |edit| {
                edit.update(
                    "label",
                    id,
                    &[
                        ("name", Value::Text(data.name.clone())),
                        ("color", Value::Text(data.color.clone())),
                    ],
                )
            },
        )
    }

    /// Deletes a label and takes it off everybody.
    pub fn delete_label(&mut self, id: i64) -> AppResult<()> {
        let old = label_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
        self.edit(ChangeLabel::new(Action::DeleteLabel, old.name), |edit| {
            for (link, _) in link_ids(edit.conn(), "label_id", id)? {
                edit.delete("person_label", link)?;
            }
            edit.delete("label", id)
        })
    }

    /// Gives a person exactly these labels.
    pub fn set_person_labels(&mut self, person: i64, labels: &[i64]) -> AppResult<()> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        for &label in labels {
            if label_row(&self.conn, label)?.is_none() {
                return Err(missing(label));
            }
        }
        let existing = link_ids(&self.conn, "person_id", person)?;
        let has = |label: i64| existing.iter().any(|&(_, other)| other == label);
        let changes = existing.iter().any(|&(_, label)| !labels.contains(&label))
            || labels.iter().any(|&label| !has(label));
        if !changes {
            return Ok(());
        }
        let subject = main_name(&self.conn, person)?.short();
        self.edit(ChangeLabel::new(Action::EditLabels, subject), |edit| {
            for &(link, label) in &existing {
                if !labels.contains(&label) {
                    edit.delete("person_label", link)?;
                }
            }
            let mut added = Vec::new();
            for &label in labels {
                if !has(label) && !added.contains(&label) {
                    added.push(label);
                    edit.insert(
                        "person_label",
                        &[("person_id", person.into()), ("label_id", label.into())],
                    )?;
                }
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::people::tests::{new_tree, person};

    fn label(name: &str, color: &str) -> LabelData {
        LabelData {
            name: name.into(),
            color: color.into(),
        }
    }

    #[test]
    fn labels_are_given_renamed_and_deleted_in_undo_steps() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Иванов")).unwrap();
        let maria = tree.create_person(person("Мария", "Иванова")).unwrap();
        let check = tree.create_label(label("  Да се провери ", "red")).unwrap();
        let archive = tree.create_label(label("От архива", "blue")).unwrap();

        tree.set_person_labels(ivan, &[check, archive]).unwrap();
        tree.set_person_labels(maria, &[archive]).unwrap();
        assert_eq!(tree.get_person(ivan).unwrap().labels, vec![check, archive]);
        let list = tree.list_people().unwrap();
        assert_eq!(list[1].labels, vec![archive]);
        let labels = tree.list_labels().unwrap();
        assert_eq!(labels[0].data.name, "Да се провери");
        assert_eq!(labels[1].count, 2);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::EditLabels, "Мария Иванова"))
        );

        // The same labels again are no change.
        tree.set_person_labels(maria, &[archive]).unwrap();
        tree.undo().unwrap();
        assert!(tree.get_person(maria).unwrap().labels.is_empty());

        tree.update_label(check, label("Провери", "orange"))
            .unwrap();
        assert_eq!(tree.list_labels().unwrap()[0].data.color, "orange");

        tree.delete_label(archive).unwrap();
        assert_eq!(tree.get_person(ivan).unwrap().labels, vec![check]);
        tree.undo().unwrap();
        assert_eq!(tree.get_person(ivan).unwrap().labels, vec![check, archive]);

        tree.delete_person(ivan).unwrap();
        assert_eq!(tree.list_labels().unwrap()[0].count, 0);
    }

    #[test]
    fn a_label_needs_a_new_name_and_a_known_colour() {
        let (_dir, mut tree) = new_tree();
        let first = tree.create_label(label("Род Желеви", "green")).unwrap();
        let code = |tree: &mut TreeFile, data| tree.create_label(data).unwrap_err().code;
        assert_eq!(
            code(&mut tree, label("род желеви", "blue")),
            ErrorCode::AlreadyExists
        );
        assert_eq!(
            code(&mut tree, label("  ", "blue")),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(&mut tree, label("Друг", "black")),
            ErrorCode::InvalidInput
        );
        // Renaming to its own name in another case is fine.
        tree.update_label(first, label("РОД ЖЕЛЕВИ", "green"))
            .unwrap();
        assert_eq!(
            tree.set_person_labels(1, &[first]).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }
}
