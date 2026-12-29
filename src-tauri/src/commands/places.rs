//! Commands for places and events (`src/api/places.ts`).

use super::AppState;
use super::people::Edited;
use crate::error::AppResult;
use crate::tree::history::HistoryState;
use crate::tree::places::{Place, PlaceData, PlaceEvent, PlaceSummary};
use tauri::State;

#[tauri::command]
pub async fn list_places(state: State<'_, AppState>) -> AppResult<Vec<PlaceSummary>> {
    state.library().tree()?.list_places()
}

#[tauri::command]
pub async fn get_place(state: State<'_, AppState>, id: i64) -> AppResult<Place> {
    state.library().tree()?.get_place(id)
}

/// The events at a place and at every place inside it.
#[tauri::command]
pub async fn place_events(state: State<'_, AppState>, id: i64) -> AppResult<Vec<PlaceEvent>> {
    state.library().tree()?.place_events(id)
}

#[tauri::command]
pub async fn create_place(state: State<'_, AppState>, place: PlaceData) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_place(place)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_place(
    state: State<'_, AppState>,
    id: i64,
    place: PlaceData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_place(id, place)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_place(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_place(id)?;
    Ok(tree.history_state())
}

/// The user's own event types used so far (for suggestions in the event form).
#[tauri::command]
pub async fn custom_event_kinds(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    state.library().tree()?.custom_event_kinds()
}
