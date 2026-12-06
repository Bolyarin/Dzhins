//! Research tasks (spec 7.6): what is left to check or look for, maybe about some
//! people and sources. Kept only in the tree file: GEDCOM has no record for them.

use super::history::{Action, ChangeLabel, Edit};
use super::people::{now, person_exists, person_missing};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Longest title and description, in characters.
pub const MAX_TASK_TITLE_CHARS: usize = 200;
pub const MAX_TASK_DESCRIPTION_CHARS: usize = 5000;

/// A task as the form sends it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskData {
    pub title: String,
    #[serde(default)]
    pub description: String,
    /// The people and sources it is about, by id.
    #[serde(default)]
    pub people: Vec<i64>,
    #[serde(default)]
    pub sources: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    #[serde(flatten)]
    pub data: TaskData,
    /// When it was added, and when it was marked done (null while open), in
    /// milliseconds since the Unix epoch.
    pub created_at: i64,
    pub done_at: Option<i64>,
}

/// What a task can be about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TaskLink {
    Person,
    Source,
}

impl TaskLink {
    fn table(self) -> &'static str {
        match self {
            TaskLink::Person => "task_person",
            TaskLink::Source => "task_source",
        }
    }

    fn column(self) -> &'static str {
        match self {
            TaskLink::Person => "person_id",
            TaskLink::Source => "source_id",
        }
    }
}

fn missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("task {id} does not exist"),
    )
}

fn source_exists(conn: &Connection, id: i64) -> AppResult<bool> {
    Ok(conn
        .prepare_cached("SELECT EXISTS (SELECT 1 FROM source WHERE id = ?1)")?
        .query_row([id], |row| row.get(0))?)
}

/// The title, the description and whether it is done.
fn task_row(conn: &Connection, id: i64) -> AppResult<(String, String, Option<i64>)> {
    conn.prepare_cached("SELECT title, description, done_at FROM task WHERE id = ?1")?
        .query_row([id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .optional()?
        .ok_or_else(|| missing(id))
}

/// The links of one task, as (link id, person or source id), in the order added.
fn links_of(conn: &Connection, link: TaskLink, task: i64) -> AppResult<Vec<(i64, i64)>> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT id, {} FROM {} WHERE task_id = ?1 ORDER BY id",
            link.column(),
            link.table()
        ))?
        .query_map([task], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

/// The people or sources of every task, by task.
fn all_links(conn: &Connection, link: TaskLink) -> AppResult<HashMap<i64, Vec<i64>>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT task_id, {} FROM {} ORDER BY id",
        link.column(),
        link.table()
    ))?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))?;
    let mut links: HashMap<i64, Vec<i64>> = HashMap::new();
    for row in rows {
        let (task, target) = row?;
        links.entry(task).or_default().push(target);
    }
    Ok(links)
}

/// Each id once, in the order given.
fn unique(ids: &[i64]) -> Vec<i64> {
    let mut seen = Vec::with_capacity(ids.len());
    for &id in ids {
        if !seen.contains(&id) {
            seen.push(id);
        }
    }
    seen
}

/// Trims the texts, checks the title is there and every person and source exists.
fn cleaned(conn: &Connection, data: TaskData) -> AppResult<TaskData> {
    let title = trimmed_text(&data.title, MAX_TASK_TITLE_CHARS, "task title")?;
    if title.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "the task has no title",
        ));
    }
    let description = trimmed_text(
        &data.description,
        MAX_TASK_DESCRIPTION_CHARS,
        "task description",
    )?;
    let people = unique(&data.people);
    for &person in &people {
        if !person_exists(conn, person)? {
            return Err(person_missing(person));
        }
    }
    let sources = unique(&data.sources);
    for &source in &sources {
        if !source_exists(conn, source)? {
            return Err(AppError::new(
                ErrorCode::RecordNotFound,
                format!("source {source} does not exist"),
            ));
        }
    }
    Ok(TaskData {
        title,
        description,
        people,
        sources,
    })
}

/// Makes the people or sources of a task exactly `wanted`.
fn save_links(edit: &mut Edit<'_>, link: TaskLink, task: i64, wanted: &[i64]) -> AppResult<()> {
    let existing = links_of(edit.conn(), link, task)?;
    for &(id, target) in &existing {
        if !wanted.contains(&target) {
            edit.delete(link.table(), id)?;
        }
    }
    for &target in wanted {
        if !existing.iter().any(|&(_, other)| other == target) {
            edit.insert(
                link.table(),
                &[("task_id", task.into()), (link.column(), target.into())],
            )?;
        }
    }
    Ok(())
}

/// Takes a person or source off every task (when it is deleted); the tasks stay.
pub(super) fn forget_in_tasks(edit: &mut Edit<'_>, link: TaskLink, id: i64) -> AppResult<()> {
    let rows: Vec<i64> = edit
        .conn()
        .prepare_cached(&format!(
            "SELECT id FROM {} WHERE {} = ?1 ORDER BY id",
            link.table(),
            link.column()
        ))?
        .query_map([id], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for row in rows {
        edit.delete(link.table(), row)?;
    }
    Ok(())
}

/// Gives the tasks of `from` to `to` (when they are merged); a task of both keeps one.
pub(super) fn move_task_links(
    edit: &mut Edit<'_>,
    link: TaskLink,
    from: i64,
    to: i64,
) -> AppResult<()> {
    let tasks_of = |conn: &Connection, id: i64| -> AppResult<Vec<(i64, i64)>> {
        Ok(conn
            .prepare_cached(&format!(
                "SELECT id, task_id FROM {} WHERE {} = ?1 ORDER BY id",
                link.table(),
                link.column()
            ))?
            .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?)
    };
    let kept = tasks_of(edit.conn(), to)?;
    for (row, task) in tasks_of(edit.conn(), from)? {
        if kept.iter().any(|&(_, other)| other == task) {
            edit.delete(link.table(), row)?;
        } else {
            edit.update(link.table(), row, &[(link.column(), to.into())])?;
        }
    }
    Ok(())
}

impl TreeFile {
    /// Every task, by id (the UI sorts them).
    pub fn list_tasks(&self) -> AppResult<Vec<Task>> {
        let mut people = all_links(&self.conn, TaskLink::Person)?;
        let mut sources = all_links(&self.conn, TaskLink::Source)?;
        let mut stmt = self.conn.prepare_cached(
            "SELECT id, title, description, created_at, done_at FROM task ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, Option<i64>>(4)?,
            ))
        })?;
        let mut tasks = Vec::new();
        for row in rows {
            let (id, title, description, created_at, done_at) = row?;
            tasks.push(Task {
                id,
                data: TaskData {
                    title,
                    description,
                    people: people.remove(&id).unwrap_or_default(),
                    sources: sources.remove(&id).unwrap_or_default(),
                },
                created_at,
                done_at,
            });
        }
        Ok(tasks)
    }

    pub fn create_task(&mut self, data: TaskData) -> AppResult<i64> {
        let data = cleaned(&self.conn, data)?;
        self.edit(
            ChangeLabel::new(Action::AddTask, data.title.clone()),
            |edit| {
                let id = edit.insert(
                    "task",
                    &[
                        ("title", Value::Text(data.title.clone())),
                        ("description", Value::Text(data.description.clone())),
                        ("created_at", now().into()),
                    ],
                )?;
                save_links(edit, TaskLink::Person, id, &data.people)?;
                save_links(edit, TaskLink::Source, id, &data.sources)?;
                Ok(id)
            },
        )
    }

    /// Changes the texts, people and sources of a task (not whether it is done).
    pub fn update_task(&mut self, id: i64, data: TaskData) -> AppResult<()> {
        let (title, description, _) = task_row(&self.conn, id)?;
        let data = cleaned(&self.conn, data)?;
        let ids = |links: Vec<(i64, i64)>| -> Vec<i64> {
            links.into_iter().map(|(_, target)| target).collect()
        };
        let same_ids = |old: &[i64], new: &[i64]| {
            old.len() == new.len() && new.iter().all(|id| old.contains(id))
        };
        let people = ids(links_of(&self.conn, TaskLink::Person, id)?);
        let sources = ids(links_of(&self.conn, TaskLink::Source, id)?);
        if title == data.title
            && description == data.description
            && same_ids(&people, &data.people)
            && same_ids(&sources, &data.sources)
        {
            return Ok(());
        }
        self.edit(
            ChangeLabel::new(Action::EditTask, data.title.clone()),
            |edit| {
                edit.update(
                    "task",
                    id,
                    &[
                        ("title", Value::Text(data.title.clone())),
                        ("description", Value::Text(data.description.clone())),
                    ],
                )?;
                save_links(edit, TaskLink::Person, id, &data.people)?;
                save_links(edit, TaskLink::Source, id, &data.sources)
            },
        )
    }

    /// Marks a task done (now) or open again.
    pub fn set_task_done(&mut self, id: i64, done: bool) -> AppResult<()> {
        let (title, _, done_at) = task_row(&self.conn, id)?;
        if done_at.is_some() == done {
            return Ok(());
        }
        let action = if done {
            Action::CompleteTask
        } else {
            Action::ReopenTask
        };
        let value = if done {
            Value::Integer(now())
        } else {
            Value::Null
        };
        self.edit(ChangeLabel::new(action, title), |edit| {
            edit.update("task", id, &[("done_at", value.clone())])
        })
    }

    pub fn delete_task(&mut self, id: i64) -> AppResult<()> {
        let (title, _, _) = task_row(&self.conn, id)?;
        self.edit(ChangeLabel::new(Action::DeleteTask, title), |edit| {
            save_links(edit, TaskLink::Person, id, &[])?;
            save_links(edit, TaskLink::Source, id, &[])?;
            edit.delete("task", id)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::merge::{MergeBoth, MergeSide, PersonMerge, SourceMerge};
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::sources::SourceData;

    fn task(title: &str, people: &[i64], sources: &[i64]) -> TaskData {
        TaskData {
            title: title.into(),
            description: String::new(),
            people: people.to_vec(),
            sources: sources.to_vec(),
        }
    }

    fn source(title: &str) -> SourceData {
        SourceData {
            title: title.into(),
            author: String::new(),
            publication: String::new(),
            repository: None,
            note: String::new(),
        }
    }

    #[test]
    fn tasks_are_added_changed_done_and_deleted_in_undo_steps() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Желев")).unwrap();
        let maria = tree.create_person(person("Мария", "Желева")).unwrap();
        let register = tree
            .create_source(source("Регистър на ражданията"))
            .unwrap();

        let mut data = task("  Акт за раждане на Иван ", &[ivan, ivan], &[register]);
        data.description = " В архива в Пловдив. ".into();
        let id = tree.create_task(data).unwrap();
        let list = tree.list_tasks().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].data.title, "Акт за раждане на Иван");
        assert_eq!(list[0].data.description, "В архива в Пловдив.");
        assert_eq!(list[0].data.people, vec![ivan]);
        assert_eq!(list[0].data.sources, vec![register]);
        assert!(list[0].created_at > 0);
        assert_eq!(list[0].done_at, None);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddTask, "Акт за раждане на Иван"))
        );

        // The same again is no change; a new person replaces the source.
        let mut same = task("Акт за раждане на Иван", &[ivan], &[register]);
        same.description = "В архива в Пловдив.".into();
        tree.update_task(id, same).unwrap();
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddTask, "Акт за раждане на Иван"))
        );
        tree.update_task(id, task("Актове за раждане", &[ivan, maria], &[]))
            .unwrap();
        let changed = &tree.list_tasks().unwrap()[0];
        assert_eq!(changed.data.people, vec![ivan, maria]);
        assert!(changed.data.sources.is_empty());
        assert_eq!(changed.data.description, "");

        tree.set_task_done(id, true).unwrap();
        assert!(tree.list_tasks().unwrap()[0].done_at.is_some());
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::CompleteTask, "Актове за раждане"))
        );
        // Done twice is no change.
        tree.set_task_done(id, true).unwrap();
        tree.undo().unwrap();
        assert_eq!(tree.list_tasks().unwrap()[0].done_at, None);
        tree.set_task_done(id, true).unwrap();
        tree.set_task_done(id, false).unwrap();
        assert_eq!(tree.list_tasks().unwrap()[0].done_at, None);

        tree.delete_task(id).unwrap();
        assert!(tree.list_tasks().unwrap().is_empty());
        tree.undo().unwrap();
        assert_eq!(tree.list_tasks().unwrap()[0].data.people, vec![ivan, maria]);
    }

    #[test]
    fn a_task_needs_a_title_and_existing_people_and_sources() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Желев")).unwrap();
        let code = |tree: &mut TreeFile, data| tree.create_task(data).unwrap_err().code;
        assert_eq!(
            code(&mut tree, task("   ", &[ivan], &[])),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(&mut tree, task(&"а".repeat(201), &[], &[])),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(&mut tree, task("Друго", &[ivan + 100], &[])),
            ErrorCode::RecordNotFound
        );
        assert_eq!(
            code(&mut tree, task("Друго", &[], &[7])),
            ErrorCode::RecordNotFound
        );
        assert_eq!(
            tree.set_task_done(5, true).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
        assert!(tree.list_tasks().unwrap().is_empty());
    }

    #[test]
    fn tasks_stay_when_their_people_and_sources_are_deleted_or_merged() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Желев")).unwrap();
        let ivan2 = tree.create_person(person("Иван", "Желев")).unwrap();
        let maria = tree.create_person(person("Мария", "Желева")).unwrap();
        let first = tree.create_source(source("Регистър")).unwrap();
        let second = tree
            .create_source(source("Регистър на ражданията"))
            .unwrap();
        let both = tree
            .create_task(task("И двамата", &[ivan, ivan2], &[first, second]))
            .unwrap();
        let other = tree
            .create_task(task("Само вторият", &[ivan2, maria], &[second]))
            .unwrap();

        let keep_people = PersonMerge {
            name: MergeSide::Keep,
            sex: MergeSide::Keep,
            living: MergeSide::Keep,
            photo: MergeSide::Keep,
            note: MergeBoth::Keep,
            birth: MergeBoth::Keep,
            death: MergeBoth::Keep,
        };
        tree.merge_people(ivan, ivan2, keep_people).unwrap();
        let keep_source = SourceMerge {
            title: MergeSide::Keep,
            author: MergeSide::Keep,
            publication: MergeSide::Keep,
            repository: MergeSide::Keep,
            note: MergeBoth::Keep,
        };
        tree.merge_sources(first, second, keep_source).unwrap();
        let tasks = tree.list_tasks().unwrap();
        let of = |id: i64| tasks.iter().find(|task| task.id == id).unwrap();
        assert_eq!(of(both).data.people, vec![ivan]);
        assert_eq!(of(both).data.sources, vec![first]);
        assert_eq!(of(other).data.people, vec![ivan, maria]);
        assert_eq!(of(other).data.sources, vec![first]);

        tree.delete_person(ivan).unwrap();
        tree.delete_source(first).unwrap();
        let tasks = tree.list_tasks().unwrap();
        assert_eq!(tasks.len(), 2);
        assert!(tasks[0].data.people.is_empty());
        assert_eq!(tasks[1].data.people, vec![maria]);
        assert!(tasks.iter().all(|task| task.data.sources.is_empty()));
        tree.undo().unwrap();
        assert_eq!(tree.list_tasks().unwrap()[1].data.sources, vec![first]);
    }
}
