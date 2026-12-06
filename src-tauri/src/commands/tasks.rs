//! Commands for research tasks (spec 7.6), `src/api/tasks.ts`.

use super::AppState;
use super::people::Edited;
use crate::error::AppResult;
use crate::tree::history::HistoryState;
use crate::tree::tasks::{Task, TaskData};
use tauri::State;

#[tauri::command]
pub async fn list_tasks(state: State<'_, AppState>) -> AppResult<Vec<Task>> {
    state.library().tree()?.list_tasks()
}

#[tauri::command]
pub async fn create_task(state: State<'_, AppState>, task: TaskData) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_task(task)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_task(
    state: State<'_, AppState>,
    id: i64,
    task: TaskData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_task(id, task)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn set_task_done(
    state: State<'_, AppState>,
    id: i64,
    done: bool,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.set_task_done(id, done)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_task(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_task(id)?;
    Ok(tree.history_state())
}
