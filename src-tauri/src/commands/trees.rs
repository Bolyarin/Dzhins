//! Commands for the start screen: the list of trees, opening and closing.

use super::AppState;
use crate::backup::{self, BackupInfo, BackupSettings, RestoreSuggestion};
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

/// Saves some people of the open tree as a new tree, which is not opened. Returns its path.
#[tauri::command]
pub async fn save_people_as_tree(
    state: State<'_, AppState>,
    people: Vec<i64>,
    folder: String,
    name: String,
) -> AppResult<String> {
    let path = state
        .library()
        .save_part(&people, Path::new(&folder), &name)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn trash_tree(state: State<'_, AppState>, path: String) -> AppResult<()> {
    state.library().trash(Path::new(&path))
}

#[tauri::command]
pub async fn forget_tree(state: State<'_, AppState>, path: String) -> AppResult<()> {
    state.library().forget(Path::new(&path))
}

/// The `.dzhins` the app was started with, once (spec 4.1).
#[tauri::command]
pub async fn take_launch_file(launch: State<'_, super::LaunchFile>) -> AppResult<Option<String>> {
    Ok(launch
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take())
}

#[tauri::command]
pub async fn reveal_tree(path: String) -> AppResult<()> {
    tauri_plugin_opener::reveal_item_in_dir(&path)
        .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))
}

#[tauri::command]
pub async fn backup_settings(state: State<'_, AppState>) -> AppResult<BackupSettings> {
    Ok(state.library().backup_settings())
}

#[tauri::command]
pub async fn set_backup_settings(
    state: State<'_, AppState>,
    settings: BackupSettings,
) -> AppResult<BackupSettings> {
    let mut library = state.library();
    library.set_backup_settings(settings)?;
    Ok(library.backup_settings())
}

/// The backups of a tree, newest first.
#[tauri::command]
pub async fn list_backups(state: State<'_, AppState>, path: String) -> AppResult<Vec<BackupInfo>> {
    state.library().list_backups(Path::new(&path))
}

/// Where a restored copy of a backup goes and the tree's name, for the restore form.
#[tauri::command]
pub async fn restore_suggestion(path: String) -> AppResult<RestoreSuggestion> {
    Ok(backup::suggest_restore(Path::new(&path)))
}

/// Restores a backup as a new tree and opens it.
#[tauri::command]
pub async fn restore_backup(
    state: State<'_, AppState>,
    backup: String,
    folder: String,
    name: String,
) -> AppResult<OpenTreeInfo> {
    state
        .library()
        .restore(Path::new(&backup), Path::new(&folder), &name)
}

/// The last backup that failed, once (the UI shows it after closing a tree).
#[tauri::command]
pub async fn take_backup_warning(state: State<'_, AppState>) -> AppResult<Option<AppError>> {
    Ok(state.library().take_backup_warning())
}
