//! Undo and redo (spec 4.3).
//!
//! Every change to a tree goes through an [`Edit`], which keeps a copy of each row before
//! and after it changed. One `Edit` is one step of the history, however many rows it
//! touches. Undo writes the "before" copies back (newest first), redo writes the "after"
//! copies again (oldest first). The history lives in memory only, so it is gone when the
//! tree closes.
//!
//! Because undo restores whole rows with their ids, every change must go through `Edit`.
//! The schema has no `ON DELETE CASCADE` for the same reason: a delete that forgot a
//! dependent row fails instead of silently losing it from the history.

use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Transaction, params_from_iter};
use serde::Serialize;

/// A table row as (column, value) pairs, in the table's column order.
pub type Row = Vec<(String, Value)>;

/// What a step of the history did, shown on the undo/redo buttons
/// ("Undo: add Иван Петров"). The UI translates `action`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeLabel {
    pub action: Action,
    /// Usually the name of the person the change is about; may be empty.
    pub subject: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    AddPerson,
    EditPerson,
    DeletePerson,
    AddFather,
    AddMother,
    AddPartner,
    AddChild,
    AddSibling,
    EditFamily,
    DeleteFamily,
    AddSource,
    EditSource,
    DeleteSource,
    AddRepository,
    EditRepository,
    DeleteRepository,
    AddPlace,
    EditPlace,
    DeletePlace,
    /// One file added; the subject is its name.
    AddMedia,
    /// Several files added at once; the subject is their number.
    AddMediaFiles,
    EditMedia,
    DeleteMedia,
    /// Media connected with a record; the subject names the record.
    LinkMedia,
    UnlinkMedia,
    /// The profile photo set, changed or removed.
    EditPhoto,
    /// The person the family view starts from; the subject is their name.
    SetMainPerson,
    /// The note for the whole tree (spec 5.11); no subject.
    EditTreeNote,
    /// Other relations of a person (spec 5.7); the subject is the person's name.
    AddAssociation,
    EditAssociation,
    DeleteAssociation,
    /// Labels (spec 5.12); the subject is the label's name.
    AddLabel,
    EditLabel,
    DeleteLabel,
    /// The labels of a person; the subject is their name.
    EditLabels,
    /// Clans (spec 5.13); the subject is the clan's name.
    AddClan,
    EditClan,
    DeleteClan,
    /// The clans of a person; the subject is their name.
    EditClans,
    /// A finding of the data checks marked "not an error" and back (spec 7.1); the
    /// subject is the person's name.
    DismissIssue,
    RestoreIssue,
    /// Duplicates (spec 7.2); the subject is the name or title of what stays.
    MergePeople,
    MergePlaces,
    MergeSources,
    /// A pair marked "not duplicates"; the subject is the first one's name or title.
    NotDuplicates,
    /// Research tasks (spec 7.6); the subject is the task's title.
    AddTask,
    EditTask,
    DeleteTask,
    /// A task marked done and open again.
    CompleteTask,
    ReopenTask,
    /// Another tree added into this one (spec 8.3); the subject is its file's name.
    AddTree,
    /// Made-up people for testing (development only); the subject is their number.
    AddSamplePeople,
}

impl ChangeLabel {
    pub fn new(action: Action, subject: impl Into<String>) -> Self {
        Self {
            action,
            subject: subject.into(),
        }
    }
}

/// What the undo and redo buttons offer right now.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryState {
    pub undo: Option<ChangeLabel>,
    pub redo: Option<ChangeLabel>,
}

#[derive(Debug, Clone, PartialEq)]
struct RowChange {
    table: &'static str,
    id: i64,
    before: Option<Row>,
    after: Option<Row>,
}

#[derive(Debug)]
struct Change {
    label: ChangeLabel,
    rows: Vec<RowChange>,
}

#[derive(Debug, Default)]
pub struct History {
    undo: Vec<Change>,
    redo: Vec<Change>,
    /// How many times the tree changed this session (edits, undos and redos).
    changes: u64,
}

impl History {
    /// Runs `f` in a transaction and records what it changed as one step.
    /// If `f` fails, nothing is written and nothing is recorded.
    /// A step that changed nothing is not recorded either.
    pub fn edit<T>(
        &mut self,
        conn: &mut Connection,
        label: ChangeLabel,
        f: impl FnOnce(&mut Edit<'_>) -> AppResult<T>,
    ) -> AppResult<T> {
        let mut edit = Edit {
            tx: conn.transaction()?,
            rows: Vec::new(),
            tracked: true,
            changed: false,
        };
        let value = f(&mut edit)?;
        let rows = edit.commit()?;
        if !rows.is_empty() {
            self.undo.push(Change { label, rows });
            self.redo.clear();
            self.changes += 1;
        }
        Ok(value)
    }

    /// Undoes the last step. Returns false if there was nothing to undo.
    pub fn undo(&mut self, conn: &mut Connection) -> AppResult<bool> {
        let Some(change) = self.undo.pop() else {
            return Ok(false);
        };
        let steps = change
            .rows
            .iter()
            .rev()
            .map(|row| (row, &row.after, &row.before));
        match write_back(conn, steps) {
            Ok(()) => {
                self.redo.push(change);
                self.changes += 1;
                Ok(true)
            }
            Err(error) => {
                self.undo.push(change);
                Err(error)
            }
        }
    }

    /// Redoes the last undone step. Returns false if there was nothing to redo.
    pub fn redo(&mut self, conn: &mut Connection) -> AppResult<bool> {
        let Some(change) = self.redo.pop() else {
            return Ok(false);
        };
        let steps = change.rows.iter().map(|row| (row, &row.before, &row.after));
        match write_back(conn, steps) {
            Ok(()) => {
                self.undo.push(change);
                self.changes += 1;
                Ok(true)
            }
            Err(error) => {
                self.redo.push(change);
                Err(error)
            }
        }
    }

    /// How many times the tree changed this session (0: not at all).
    pub fn changes(&self) -> u64 {
        self.changes
    }

    pub fn state(&self) -> HistoryState {
        HistoryState {
            undo: self.undo.last().map(|change| change.label.clone()),
            redo: self.redo.last().map(|change| change.label.clone()),
        }
    }
}

/// A transaction that records every row it changes. Get one from [`History::edit`].
pub struct Edit<'conn> {
    tx: Transaction<'conn>,
    rows: Vec<RowChange>,
    /// False for a change that is not an undo step (see [`Edit::untracked`]): then
    /// nothing is recorded, which keeps a big import fast and small in memory.
    tracked: bool,
    changed: bool,
}

impl<'conn> Edit<'conn> {
    /// A transaction with the same checks and helpers as a normal edit, but outside the
    /// history: for filling a new tree (the GEDCOM import), which is not an undo step.
    pub(super) fn untracked(conn: &'conn mut Connection) -> AppResult<Self> {
        Ok(Self {
            tx: conn.transaction()?,
            rows: Vec::new(),
            tracked: false,
            changed: false,
        })
    }

    /// Commits an untracked edit.
    pub(super) fn finish(self) -> AppResult<()> {
        self.tx.commit()?;
        Ok(())
    }
}

impl Edit<'_> {
    /// For reading inside the edit. Writes must use `insert`, `update` and `delete`.
    pub fn conn(&self) -> &Connection {
        &self.tx
    }

    /// True once anything has been changed in this edit.
    pub fn has_changes(&self) -> bool {
        self.changed
    }

    /// Inserts a row and returns its id.
    pub fn insert(&mut self, table: &'static str, values: &[(&str, Value)]) -> AppResult<i64> {
        let columns: Vec<&str> = values.iter().map(|(column, _)| *column).collect();
        let sql = format!(
            "INSERT INTO {table} ({}) VALUES ({})",
            columns.join(", "),
            vec!["?"; columns.len()].join(", ")
        );
        self.tx
            .prepare_cached(&sql)?
            .execute(params_from_iter(values.iter().map(|(_, value)| value)))?;
        let id = self.tx.last_insert_rowid();
        self.changed = true;
        if self.tracked {
            let after = read_row(&self.tx, table, id)?;
            self.rows.push(RowChange {
                table,
                id,
                before: None,
                after,
            });
        }
        Ok(id)
    }

    /// Sets some columns of a row. Does nothing (and records nothing) if they already
    /// have these values.
    pub fn update(
        &mut self,
        table: &'static str,
        id: i64,
        values: &[(&str, Value)],
    ) -> AppResult<()> {
        let before = read_row(&self.tx, table, id)?.ok_or_else(|| missing(table, id))?;
        let unchanged = values
            .iter()
            .all(|(column, value)| column_value(&before, column) == Some(value));
        if unchanged {
            return Ok(());
        }
        let sets: Vec<String> = values
            .iter()
            .map(|(column, _)| format!("{column} = ?"))
            .collect();
        let sql = format!("UPDATE {table} SET {} WHERE id = ?", sets.join(", "));
        let params = values
            .iter()
            .map(|(_, value)| value.clone())
            .chain([Value::Integer(id)]);
        self.tx
            .prepare_cached(&sql)?
            .execute(params_from_iter(params))?;
        self.changed = true;
        if self.tracked {
            let after = read_row(&self.tx, table, id)?;
            self.rows.push(RowChange {
                table,
                id,
                before: Some(before),
                after,
            });
        }
        Ok(())
    }

    pub fn delete(&mut self, table: &'static str, id: i64) -> AppResult<()> {
        let before = read_row(&self.tx, table, id)?.ok_or_else(|| missing(table, id))?;
        self.tx
            .prepare_cached(&format!("DELETE FROM {table} WHERE id = ?1"))?
            .execute([id])?;
        self.changed = true;
        if self.tracked {
            self.rows.push(RowChange {
                table,
                id,
                before: Some(before),
                after: None,
            });
        }
        Ok(())
    }

    /// Makes the child rows of one parent (e.g. the events of a person) match `items`:
    /// an item with an id updates that row, an item without one is inserted, and the
    /// rows in `existing` that no item mentions are deleted. An id that is not in
    /// `existing` belongs to another parent and is refused. Returns the id of each
    /// item's row, in the order of `items`.
    ///
    /// Rows that refer to the deleted ones (e.g. citations of a deleted event) must be
    /// deleted first; [`removed`] tells which rows those are.
    pub fn sync<T>(
        &mut self,
        table: &'static str,
        existing: &[i64],
        items: &[T],
        id_of: impl Fn(&T) -> Option<i64>,
        mut values_of: impl FnMut(&mut Self, &T) -> AppResult<Vec<(&'static str, Value)>>,
    ) -> AppResult<Vec<i64>> {
        let mut ids = Vec::with_capacity(items.len());
        for item in items {
            let id = id_of(item);
            if let Some(id) = id
                && !existing.contains(&id)
            {
                return Err(AppError::new(
                    ErrorCode::RecordNotFound,
                    format!("{table} {id} belongs to another record"),
                ));
            }
            let values = values_of(self, item)?;
            ids.push(match id {
                Some(id) => {
                    self.update(table, id, &values)?;
                    id
                }
                None => self.insert(table, &values)?,
            });
        }
        for &id in existing {
            if !items.iter().any(|item| id_of(item) == Some(id)) {
                self.delete(table, id)?;
            }
        }
        Ok(ids)
    }

    fn commit(self) -> AppResult<Vec<RowChange>> {
        self.tx.commit()?;
        Ok(self.rows)
    }
}

/// The rows in `existing` that `sync` will delete because no item mentions them.
pub fn removed<T>(existing: &[i64], items: &[T], id_of: impl Fn(&T) -> Option<i64>) -> Vec<i64> {
    existing
        .iter()
        .copied()
        .filter(|&id| !items.iter().any(|item| id_of(item) == Some(id)))
        .collect()
}

/// Writes rows back to the state they had at some point of the history, in one
/// transaction. Each step is (row, the state it is in now, the state to restore).
fn write_back<'a>(
    conn: &mut Connection,
    steps: impl Iterator<Item = (&'a RowChange, &'a Option<Row>, &'a Option<Row>)>,
) -> AppResult<()> {
    let tx = conn.transaction()?;
    // Rows come back one by one, so a child may briefly point to a parent that is
    // restored a moment later. The check runs at commit instead.
    tx.pragma_update(None, "defer_foreign_keys", true)?;
    for (change, now, target) in steps {
        let (table, id) = (change.table, change.id);
        let affected = match (now, target) {
            (_, None) => tx.execute(&format!("DELETE FROM {table} WHERE id = ?1"), [id])?,
            (None, Some(row)) => {
                let columns: Vec<&str> = row.iter().map(|(column, _)| column.as_str()).collect();
                let sql = format!(
                    "INSERT INTO {table} ({}) VALUES ({})",
                    columns.join(", "),
                    vec!["?"; columns.len()].join(", ")
                );
                tx.execute(&sql, params_from_iter(row.iter().map(|(_, value)| value)))?
            }
            (Some(_), Some(row)) => {
                let rest: Vec<&(String, Value)> =
                    row.iter().filter(|(column, _)| column != "id").collect();
                let sets: Vec<String> = rest
                    .iter()
                    .map(|(column, _)| format!("{column} = ?"))
                    .collect();
                let sql = format!("UPDATE {table} SET {} WHERE id = ?", sets.join(", "));
                let params = rest
                    .iter()
                    .map(|(_, value)| value.clone())
                    .chain([Value::Integer(id)]);
                tx.execute(&sql, params_from_iter(params))?
            }
        };
        if affected != 1 {
            return Err(AppError::new(
                ErrorCode::Database,
                format!("the history no longer matches {table} {id}"),
            ));
        }
    }
    tx.commit()?;
    Ok(())
}

fn read_row(conn: &Connection, table: &str, id: i64) -> AppResult<Option<Row>> {
    let mut stmt = conn.prepare_cached(&format!("SELECT * FROM {table} WHERE id = ?1"))?;
    let columns: Vec<String> = stmt.column_names().map(String::from).collect();
    let values = stmt
        .query_row([id], |row| {
            (0..columns.len())
                .map(|index| row.get::<_, Value>(index))
                .collect::<Result<Vec<_>, _>>()
        })
        .optional()?;
    Ok(values.map(|values| columns.into_iter().zip(values).collect()))
}

fn column_value<'a>(row: &'a Row, column: &str) -> Option<&'a Value> {
    row.iter()
        .find(|(name, _)| name == column)
        .map(|(_, value)| value)
}

fn missing(table: &str, id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("{table} {id} does not exist"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE item (
                 id INTEGER PRIMARY KEY,
                 name TEXT NOT NULL,
                 score REAL,
                 data BLOB
             ) STRICT;
             CREATE TABLE part (
                 id INTEGER PRIMARY KEY,
                 item_id INTEGER NOT NULL REFERENCES item (id),
                 label TEXT NOT NULL
             ) STRICT;",
        )
        .unwrap();
        conn
    }

    fn label(subject: &str) -> ChangeLabel {
        ChangeLabel::new(Action::EditPerson, subject)
    }

    /// Every row of a table, for comparing whole states.
    fn dump(conn: &Connection, table: &str) -> Vec<Row> {
        let mut stmt = conn
            .prepare(&format!("SELECT id FROM {table} ORDER BY id"))
            .unwrap();
        let ids: Vec<i64> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        ids.into_iter()
            .map(|id| read_row(conn, table, id).unwrap().unwrap())
            .collect()
    }

    fn insert_item(history: &mut History, conn: &mut Connection, name: &str) -> i64 {
        history
            .edit(conn, label(name), |edit| {
                edit.insert("item", &[("name", name.to_string().into())])
            })
            .unwrap()
    }

    #[test]
    fn undo_and_redo_an_insert() {
        let mut conn = setup();
        let mut history = History::default();
        let id = insert_item(&mut history, &mut conn, "Иван");
        let inserted = dump(&conn, "item");

        assert!(history.undo(&mut conn).unwrap());
        assert!(dump(&conn, "item").is_empty());

        assert!(history.redo(&mut conn).unwrap());
        assert_eq!(dump(&conn, "item"), inserted);
        assert_eq!(
            read_row(&conn, "item", id).unwrap().unwrap()[0].1,
            Value::Integer(id)
        );
    }

    #[test]
    fn undo_and_redo_restore_every_kind_of_value_exactly() {
        let mut conn = setup();
        let mut history = History::default();
        let id = history
            .edit(&mut conn, label("x"), |edit| {
                edit.insert(
                    "item",
                    &[
                        ("name", "first".to_string().into()),
                        ("score", 0.1_f64.into()),
                        ("data", vec![0_u8, 255, 7].into()),
                    ],
                )
            })
            .unwrap();
        let before = dump(&conn, "item");

        history
            .edit(&mut conn, label("x"), |edit| {
                edit.update(
                    "item",
                    id,
                    &[
                        ("name", "second".to_string().into()),
                        ("score", Value::Null),
                        ("data", Value::Null),
                    ],
                )
            })
            .unwrap();
        let after = dump(&conn, "item");
        assert_ne!(before, after);

        history.undo(&mut conn).unwrap();
        assert_eq!(dump(&conn, "item"), before);
        history.redo(&mut conn).unwrap();
        assert_eq!(dump(&conn, "item"), after);
    }

    #[test]
    fn undo_and_redo_a_delete_of_a_parent_and_its_children() {
        let mut conn = setup();
        let mut history = History::default();
        let item = insert_item(&mut history, &mut conn, "parent");
        history
            .edit(&mut conn, label("parts"), |edit| {
                for name in ["a", "b"] {
                    edit.insert(
                        "part",
                        &[("item_id", item.into()), ("label", name.to_string().into())],
                    )?;
                }
                Ok(())
            })
            .unwrap();
        let (items, parts) = (dump(&conn, "item"), dump(&conn, "part"));

        history
            .edit(&mut conn, label("delete"), |edit| {
                for id in [1, 2] {
                    edit.delete("part", id)?;
                }
                edit.delete("item", item)
            })
            .unwrap();
        assert!(dump(&conn, "item").is_empty());
        assert!(dump(&conn, "part").is_empty());

        history.undo(&mut conn).unwrap();
        assert_eq!(dump(&conn, "item"), items);
        assert_eq!(dump(&conn, "part"), parts);

        history.redo(&mut conn).unwrap();
        assert!(dump(&conn, "item").is_empty());
        assert!(dump(&conn, "part").is_empty());
    }

    #[test]
    fn one_edit_is_one_step() {
        let mut conn = setup();
        let mut history = History::default();
        history
            .edit(&mut conn, label("three"), |edit| {
                for name in ["a", "b", "c"] {
                    edit.insert("item", &[("name", name.to_string().into())])?;
                }
                Ok(())
            })
            .unwrap();
        assert_eq!(dump(&conn, "item").len(), 3);

        history.undo(&mut conn).unwrap();
        assert!(dump(&conn, "item").is_empty());
        assert!(!history.undo(&mut conn).unwrap());
    }

    #[test]
    fn a_failed_edit_writes_and_records_nothing() {
        let mut conn = setup();
        let mut history = History::default();
        let result: AppResult<()> = history.edit(&mut conn, label("broken"), |edit| {
            edit.insert("item", &[("name", "kept?".to_string().into())])?;
            // No item 99, so the foreign key fails.
            edit.insert(
                "part",
                &[("item_id", 99.into()), ("label", "x".to_string().into())],
            )?;
            Ok(())
        });
        assert!(result.is_err());
        assert!(dump(&conn, "item").is_empty());
        assert_eq!(history.state(), HistoryState::default());
    }

    #[test]
    fn an_edit_that_changes_nothing_is_not_recorded() {
        let mut conn = setup();
        let mut history = History::default();
        let id = insert_item(&mut history, &mut conn, "same");
        history.undo(&mut conn).unwrap();
        history.redo(&mut conn).unwrap();

        history
            .edit(&mut conn, label("no-op"), |edit| {
                edit.update("item", id, &[("name", "same".to_string().into())])?;
                assert!(!edit.has_changes());
                Ok(())
            })
            .unwrap();
        // The redo stack is not cleared and the last step is still the insert.
        assert_eq!(history.state().undo, Some(label("same")));
    }

    #[test]
    fn a_new_edit_clears_redo() {
        let mut conn = setup();
        let mut history = History::default();
        insert_item(&mut history, &mut conn, "first");
        history.undo(&mut conn).unwrap();
        assert_eq!(history.state().redo, Some(label("first")));

        insert_item(&mut history, &mut conn, "second");
        assert_eq!(
            history.state(),
            HistoryState {
                undo: Some(label("second")),
                redo: None
            }
        );
        assert!(!history.redo(&mut conn).unwrap());
    }

    #[test]
    fn state_names_the_steps_on_both_sides() {
        let mut conn = setup();
        let mut history = History::default();
        assert_eq!(history.state(), HistoryState::default());
        insert_item(&mut history, &mut conn, "a");
        insert_item(&mut history, &mut conn, "b");
        history.undo(&mut conn).unwrap();
        assert_eq!(
            history.state(),
            HistoryState {
                undo: Some(label("a")),
                redo: Some(label("b"))
            }
        );
    }

    #[test]
    fn update_and_delete_report_a_missing_row() {
        let mut conn = setup();
        let mut history = History::default();
        let error = history
            .edit(&mut conn, label("x"), |edit| {
                edit.update("item", 5, &[("name", "x".to_string().into())])
            })
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);
        let error = history
            .edit(&mut conn, label("x"), |edit| edit.delete("item", 5))
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);
    }

    #[test]
    fn a_failed_undo_changes_nothing_and_can_be_retried() {
        let mut conn = setup();
        let mut history = History::default();
        let first = insert_item(&mut history, &mut conn, "first");
        let second = insert_item(&mut history, &mut conn, "second");
        history
            .edit(&mut conn, label("both"), |edit| {
                edit.update("item", first, &[("name", "1".to_string().into())])?;
                edit.update("item", second, &[("name", "2".to_string().into())])
            })
            .unwrap();
        // Something outside the history removes a row the last step touched.
        let saved = read_row(&conn, "item", first).unwrap().unwrap();
        conn.execute("DELETE FROM item WHERE id = ?1", [first])
            .unwrap();
        let state = dump(&conn, "item");

        let error = history.undo(&mut conn).unwrap_err();
        assert_eq!(error.code, ErrorCode::Database);
        assert_eq!(
            dump(&conn, "item"),
            state,
            "the partial undo was rolled back"
        );
        assert_eq!(history.state().undo, Some(label("both")));

        // Put the row back and the undo works.
        let columns: Vec<&str> = saved.iter().map(|(c, _)| c.as_str()).collect();
        conn.execute(
            &format!(
                "INSERT INTO item ({}) VALUES (?, ?, ?, ?)",
                columns.join(", ")
            ),
            params_from_iter(saved.iter().map(|(_, v)| v)),
        )
        .unwrap();
        history.undo(&mut conn).unwrap();
        let names: Vec<Value> = dump(&conn, "item")
            .into_iter()
            .map(|row| row[1].1.clone())
            .collect();
        assert_eq!(
            names,
            vec![
                Value::from("first".to_string()),
                Value::from("second".to_string())
            ]
        );
    }

    #[test]
    fn serializes_the_state_for_the_ui() {
        let state = HistoryState {
            undo: Some(ChangeLabel::new(Action::AddPerson, "Иван Петров")),
            redo: None,
        };
        assert_eq!(
            serde_json::to_string(&state).unwrap(),
            r#"{"undo":{"action":"addPerson","subject":"Иван Петров"},"redo":null}"#
        );
    }
}
