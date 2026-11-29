//! Commands for sources and repositories (`src/api/sources.ts`).

use super::AppState;
use super::people::Edited;
use crate::error::AppResult;
use crate::tree::history::HistoryState;
use crate::tree::sources::{
    Repository, RepositoryData, RepositorySummary, Source, SourceData, SourceSummary,
};
use tauri::State;

#[tauri::command]
pub async fn list_sources(state: State<'_, AppState>) -> AppResult<Vec<SourceSummary>> {
    state.library().tree()?.list_sources()
}

#[tauri::command]
pub async fn get_source(state: State<'_, AppState>, id: i64) -> AppResult<Source> {
    state.library().tree()?.get_source(id)
}

#[tauri::command]
pub async fn create_source(
    state: State<'_, AppState>,
    source: SourceData,
) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_source(source)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_source(
    state: State<'_, AppState>,
    id: i64,
    source: SourceData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_source(id, source)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_source(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_source(id)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn list_repositories(state: State<'_, AppState>) -> AppResult<Vec<RepositorySummary>> {
    state.library().tree()?.list_repositories()
}

#[tauri::command]
pub async fn get_repository(state: State<'_, AppState>, id: i64) -> AppResult<Repository> {
    state.library().tree()?.get_repository(id)
}

#[tauri::command]
pub async fn create_repository(
    state: State<'_, AppState>,
    repository: RepositoryData,
) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_repository(repository)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_repository(
    state: State<'_, AppState>,
    id: i64,
    repository: RepositoryData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_repository(id, repository)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_repository(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_repository(id)?;
    Ok(tree.history_state())
}
