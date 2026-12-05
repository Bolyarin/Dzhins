//! Commands for other relations between people (spec 5.7) and labels (spec 5.12),
//! `src/api/relations.ts`.

use super::AppState;
use super::people::Edited;
use crate::error::AppResult;
use crate::tree::associations::{Association, AssociationData};
use crate::tree::history::HistoryState;
use crate::tree::labels::{Label, LabelData};
use tauri::State;

#[tauri::command]
pub async fn associations(
    state: State<'_, AppState>,
    person_id: i64,
) -> AppResult<Vec<Association>> {
    state.library().tree()?.associations(person_id)
}

#[tauri::command]
pub async fn add_association(
    state: State<'_, AppState>,
    association: AssociationData,
) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.add_association(association)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_association(
    state: State<'_, AppState>,
    id: i64,
    association: AssociationData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_association(id, association)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_association(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_association(id)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn list_labels(state: State<'_, AppState>) -> AppResult<Vec<Label>> {
    state.library().tree()?.list_labels()
}

#[tauri::command]
pub async fn create_label(state: State<'_, AppState>, label: LabelData) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_label(label)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_label(
    state: State<'_, AppState>,
    id: i64,
    label: LabelData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_label(id, label)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_label(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_label(id)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn set_person_labels(
    state: State<'_, AppState>,
    person_id: i64,
    labels: Vec<i64>,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.set_person_labels(person_id, &labels)?;
    Ok(tree.history_state())
}
