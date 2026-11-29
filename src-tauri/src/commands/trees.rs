//! Commands for the start screen: the list of trees, opening and closing.

use super::AppState;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::library::{OpenTreeInfo, TreeListItem};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

/// Folder under "Documents" where new trees go by default.
pub const DEFAULT_FOLDER_NAME: &str = "Dzhins";

#[tauri::command]
pub async fn list_trees(state: State<'_, AppState>) -> AppResult<Vec<TreeListItem>> {
    Ok(state.library().list())
}

#[tauri::command]
pub async fn current_tree(state: State<'_, AppState>) -> AppResult<Option<OpenTreeInfo>> {
    state.library().current()
}

#[tauri::command]
pub async fn default_tree_folder(app: AppHandle) -> AppResult<String> {
    let documents = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    Ok(documents
        .join(DEFAULT_FOLDER_NAME)
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
pub async fn create_tree(
    state: State<'_, AppState>,
    folder: String,
    name: String,
) -> AppResult<OpenTreeInfo> {
    state.library().create(Path::new(&folder), &name)
}

#[tauri::command]
pub async fn open_tree(state: State<'_, AppState>, path: String) -> AppResult<OpenTreeInfo> {
    state.library().open(Path::new(&path))
}

#[tauri::command]
pub async fn close_tree(state: State<'_, AppState>) -> AppResult<()> {
    state.library().close()
}

#[tauri::command]
pub async fn rename_tree(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> AppResult<String> {
    let new_path = state.library().rename(Path::new(&path), &new_name)?;
    Ok(new_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn duplicate_tree(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> AppResult<String> {
    let new_path = state.library().duplicate(Path::new(&path), &new_name)?;
    Ok(new_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn trash_tree(state: State<'_, AppState>, path: String) -> AppResult<()> {
    state.library().trash(Path::new(&path))
}

#[tauri::command]
pub async fn forget_tree(state: State<'_, AppState>, path: String) -> AppResult<()> {
    state.library().forget(Path::new(&path))
}

#[tauri::command]
pub async fn reveal_tree(path: String) -> AppResult<()> {
    tauri_plugin_opener::reveal_item_in_dir(&path)
        .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))
}
