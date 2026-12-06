//! Commands for the data checks (spec 7.1), `src/api/checks.ts`.

use super::AppState;
use crate::error::AppResult;
use crate::tree::checks::{CheckSettings, Issue};
use crate::tree::history::HistoryState;
use tauri::State;

#[tauri::command]
pub async fn check_tree(
    state: State<'_, AppState>,
    settings: CheckSettings,
) -> AppResult<Vec<Issue>> {
    state.library().tree()?.check_tree(settings)
}

#[tauri::command]
pub async fn dismiss_issue(state: State<'_, AppState>, key: String) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.dismiss_issue(&key)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn restore_issue(state: State<'_, AppState>, key: String) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.restore_issue(&key)?;
    Ok(tree.history_state())
}
