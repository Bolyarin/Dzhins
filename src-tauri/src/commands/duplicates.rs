//! Commands for duplicates and merging (spec 7.2), `src/api/duplicates.ts`.

use super::AppState;
use crate::error::AppResult;
use crate::tree::duplicates::{DuplicateKind, DuplicatePair};
use crate::tree::history::HistoryState;
use crate::tree::merge::{PersonMerge, PlaceMerge, SourceMerge};
use tauri::State;

#[tauri::command]
pub async fn duplicates(
    state: State<'_, AppState>,
    kind: DuplicateKind,
) -> AppResult<Vec<DuplicatePair>> {
    state.library().tree()?.duplicates(kind)
}

#[tauri::command]
pub async fn mark_not_duplicates(
    state: State<'_, AppState>,
    kind: DuplicateKind,
    first: i64,
    second: i64,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.mark_not_duplicates(kind, first, second)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn merge_people(
    state: State<'_, AppState>,
    keep: i64,
    other: i64,
    choice: PersonMerge,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.merge_people(keep, other, choice)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn merge_places(
    state: State<'_, AppState>,
    keep: i64,
    other: i64,
    choice: PlaceMerge,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.merge_places(keep, other, choice)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn merge_sources(
    state: State<'_, AppState>,
    keep: i64,
    other: i64,
    choice: SourceMerge,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.merge_sources(keep, other, choice)?;
    Ok(tree.history_state())
}
