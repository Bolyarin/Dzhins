//! Commands for people (`src/api/people.ts`) and for undo/redo (`src/api/history.ts`).
//!
//! Every command that changes the tree returns the new [`HistoryState`], so the undo
//! and redo buttons are always up to date.

use super::AppState;
use crate::error::AppResult;
use crate::tree::branch::Around;
use crate::tree::history::HistoryState;
use crate::tree::people::{Person, PersonData, PersonSummary};
use serde::Serialize;
use tauri::State;

/// The result of a change plus the new state of the undo/redo buttons.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Edited<T> {
    pub value: T,
    pub history: HistoryState,
}

/// The person the family view starts from.
#[tauri::command]
pub async fn main_person(state: State<'_, AppState>) -> AppResult<Option<i64>> {
    state.library().tree()?.main_person()
}

#[tauri::command]
pub async fn set_main_person(
    state: State<'_, AppState>,
    person_id: Option<i64>,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.set_main_person(person_id)?;
    Ok(tree.history_state())
}

/// The note for the whole tree (spec 5.11).
#[tauri::command]
pub async fn tree_note(state: State<'_, AppState>) -> AppResult<String> {
    state.library().tree()?.tree_note()
}

#[tauri::command]
pub async fn set_tree_note(state: State<'_, AppState>, note: String) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.set_tree_note(&note)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn list_people(state: State<'_, AppState>) -> AppResult<Vec<PersonSummary>> {
    state.library().tree()?.list_people()
}

/// The given people who still exist, plus their ancestors, descendants or partners.
#[tauri::command]
pub async fn extend_selection(
    state: State<'_, AppState>,
    people: Vec<i64>,
    add: Option<Around>,
) -> AppResult<Vec<i64>> {
    state.library().tree()?.extend_selection(&people, add)
}

#[tauri::command]
pub async fn get_person(state: State<'_, AppState>, id: i64) -> AppResult<Person> {
    state.library().tree()?.get_person(id)
}

#[tauri::command]
pub async fn create_person(
    state: State<'_, AppState>,
    person: PersonData,
) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_person(person)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_person(
    state: State<'_, AppState>,
    id: i64,
    person: PersonData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_person(id, person)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_person(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_person(id)?;
    Ok(tree.history_state())
}

/// Development only: adds made-up people (see `tree/sample.rs`).
#[tauri::command]
pub async fn add_sample_people(state: State<'_, AppState>, count: u32) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let seed = crate::tree::now_millis();
    tree.add_sample_people(count, seed)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn history_state(state: State<'_, AppState>) -> AppResult<HistoryState> {
    Ok(state.library().tree()?.history_state())
}

#[tauri::command]
pub async fn undo(state: State<'_, AppState>) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.undo()?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn redo(state: State<'_, AppState>) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.redo()?;
    Ok(tree.history_state())
}
