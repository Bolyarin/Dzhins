//! Commands for couples, children and quick-add (`src/api/families.ts`).

use super::AppState;
use super::people::Edited;
use crate::error::AppResult;
use crate::tree::charts::{AncestorNode, DescendantNode, WholeTree};
use crate::tree::families::{Family, FamilyData, NewRelative, PersonFamily};
use crate::tree::history::HistoryState;
use crate::tree::timeline::Timeline;
use tauri::State;

#[tauri::command]
pub async fn get_family(state: State<'_, AppState>, id: i64) -> AppResult<Family> {
    state.library().tree()?.get_family(id)
}

#[tauri::command]
pub async fn update_family(
    state: State<'_, AppState>,
    id: i64,
    family: FamilyData,
) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.update_family(id, family)?;
    Ok(tree.history_state())
}

#[tauri::command]
pub async fn delete_family(state: State<'_, AppState>, id: i64) -> AppResult<HistoryState> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    tree.delete_family(id)?;
    Ok(tree.history_state())
}

/// The parents, couples and siblings of a person.
#[tauri::command]
pub async fn person_family(state: State<'_, AppState>, person_id: i64) -> AppResult<PersonFamily> {
    state.library().tree()?.person_family(person_id)
}

/// Adds a father, mother, partner, child or sibling; returns the relative's id.
#[tauri::command]
pub async fn add_relative(
    state: State<'_, AppState>,
    person_id: i64,
    relative: NewRelative,
) -> AppResult<Edited<i64>> {
    let mut library = state.library();
    let tree = library.tree_mut()?;
    let id = tree.add_relative(person_id, relative)?;
    Ok(Edited {
        value: id,
        history: tree.history_state(),
    })
}

/// The ancestors of a person, `generations` deep (spec 6.11).
#[tauri::command]
pub async fn ancestors(
    state: State<'_, AppState>,
    person_id: i64,
    generations: u32,
) -> AppResult<AncestorNode> {
    state.library().tree()?.ancestors(person_id, generations)
}

/// The descendants of a person, `generations` deep (spec 6.11).
#[tauri::command]
pub async fn descendants(
    state: State<'_, AppState>,
    person_id: i64,
    generations: u32,
) -> AppResult<DescendantNode> {
    state.library().tree()?.descendants(person_id, generations)
}

/// The timeline of a person (spec 6.14).
#[tauri::command]
pub async fn timeline(state: State<'_, AppState>, person_id: i64) -> AppResult<Timeline> {
    state.library().tree()?.timeline(person_id)
}

/// The timeline of a couple (spec 6.14).
#[tauri::command]
pub async fn family_timeline(state: State<'_, AppState>, family_id: i64) -> AppResult<Timeline> {
    state.library().tree()?.family_timeline(family_id)
}

/// Everyone connected to a person (spec 6.13).
#[tauri::command]
pub async fn whole_tree(state: State<'_, AppState>, person_id: i64) -> AppResult<WholeTree> {
    state.library().tree()?.whole_tree(person_id)
}
