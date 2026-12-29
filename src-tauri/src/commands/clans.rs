//! Commands for the clans (spec 5.13), `src/api/clans.ts`.

use super::AppState;
use super::people::Edited;
use crate::error::AppResult;
use crate::tree::clans::{ClanData, Clans};
use crate::tree::families::FamilyData;
use crate::tree::history::HistoryState;
use tauri::State;

/// The clans of the tree and who has them.
#[tauri::command]
pub async fn clans(state: State<'_, AppState>) -> AppResult<Clans> {
    state.library().tree()?.clans()
}

/// Creates a clan and gives it to a person, if one is named; returns its id.
#[tauri::command]
pub async fn create_clan(
    state: State<'_, AppState>,
    clan: ClanData,
    person_id: Option<i64>,
) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.create_clan(clan, person_id)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

#[tauri::command]
pub async fn update_clan(
    state: State<'_, AppState>,
    id: i64,
    clan: ClanData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_clan(id, clan)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_clan(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_clan(id)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn add_person_clan(
    state: State<'_, AppState>,
    person_id: i64,
    clan_id: i64,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.add_person_clan(person_id, clan_id)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn remove_person_clan(
    state: State<'_, AppState>,
    person_id: i64,
    clan_id: i64,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.remove_person_clan(person_id, clan_id)?;
    Ok(tree.history_state())
}

/// How many people have a clan only through this person: their children get it by hand
/// when the person is deleted.
#[tauri::command]
pub async fn preview_delete_person(state: State<'_, AppState>, id: i64) -> AppResult<usize> {
    state.library().tree_mut()?.preview_delete_person(id)
}

/// The same for deleting a couple.
#[tauri::command]
pub async fn preview_delete_family(state: State<'_, AppState>, id: i64) -> AppResult<usize> {
    state.library().tree_mut()?.preview_delete_family(id)
}

/// The same for saving a changed couple.
#[tauri::command]
pub async fn preview_update_family(
    state: State<'_, AppState>,
    id: i64,
    family: FamilyData,
) -> AppResult<usize> {
    state
        .library()
        .tree_mut()?
        .preview_update_family(id, family)
}
