//! Commands for media (`src/api/media.ts`). The pictures themselves reach the window
//! through the `media:` protocol (`src/media_protocol.rs`).

use super::AppState;
use super::people::Edited;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::tree::history::HistoryState;
use crate::tree::media::{
    LinkInfo, Media, MediaData, MediaOwner, MediaSummary, PhotoChoice, StoredFile, file_name_of,
    inspect_file,
};
use std::path::PathBuf;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn list_media(state: State<'_, AppState>) -> AppResult<Vec<MediaSummary>> {
    state.library().tree()?.list_media()
}

#[tauri::command]
pub async fn get_media(state: State<'_, AppState>, id: i64) -> AppResult<Media> {
    state.library().tree()?.get_media(id)
}

/// The media of each record, for the media rows of the profile and the forms.
#[tauri::command]
pub async fn owner_media(
    state: State<'_, AppState>,
    owners: Vec<MediaOwner>,
) -> AppResult<Vec<Vec<MediaSummary>>> {
    state.library().tree()?.owner_media(&owners)
}

/// Copies one file into the tree; `create_media` then makes media items of the stored
/// files. The file is read and its thumbnail made before taking the lock, so the UI
/// can store several files at once and stays responsive.
#[tauri::command]
pub async fn store_media_file(state: State<'_, AppState>, path: String) -> AppResult<StoredFile> {
    let path = PathBuf::from(path);
    let facts = inspect_file(&path)?;
    let mut library = state.library();
    let file_id = library.tree_mut()?.store_file(&path, &facts)?;
    Ok(StoredFile {
        file_id,
        file_name: file_name_of(&path),
        kind: facts.kind,
    })
}

#[tauri::command]
pub async fn create_media(
    state: State<'_, AppState>,
    files: Vec<StoredFile>,
    owner: Option<MediaOwner>,
) -> AppResult<Edited<Vec<i64>>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let ids = tree.create_media(files, owner)?;
    Ok(Edited {
        value: ids,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_media(
    state: State<'_, AppState>,
    id: i64,
    media: MediaData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_media(id, media)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_media(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_media(id)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn link_media(
    state: State<'_, AppState>,
    ids: Vec<i64>,
    owner: MediaOwner,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.link_media(&ids, owner)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn unlink_media(
    state: State<'_, AppState>,
    id: i64,
    owner: MediaOwner,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.unlink_media(id, owner)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn set_profile_photo(
    state: State<'_, AppState>,
    person_id: i64,
    photo: Option<PhotoChoice>,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.set_profile_photo(person_id, photo)?;
    Ok(tree.history_state())
}

/// What a media item can be connected with through a person.
#[tauri::command]
pub async fn media_link_targets(
    state: State<'_, AppState>,
    person_id: i64,
) -> AppResult<Vec<LinkInfo>> {
    state.library().tree()?.link_targets(person_id)
}

/// Opens a media item in the program Windows uses for its type, from a temporary copy.
#[tauri::command]
pub async fn open_media(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let path = state.library().tree_mut()?.temp_copy(id)?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))
}

/// Writes a media item's file where the user chose ("Save as").
#[tauri::command]
pub async fn save_media(state: State<'_, AppState>, id: i64, path: String) -> AppResult<()> {
    state.library().tree()?.save_media(id, &PathBuf::from(path))
}

/// Writes the files of all media items into a folder. Returns how many were written.
#[tauri::command]
pub async fn export_media(state: State<'_, AppState>, folder: String) -> AppResult<usize> {
    state.library().tree()?.export_files(&PathBuf::from(folder))
}
