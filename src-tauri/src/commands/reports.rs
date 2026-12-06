//! PDF reports (spec 7.4), `src/api/reports.ts`. These commands give the UI the data; it
//! makes the PDF, which `exports` writes and opens.

use super::AppState;
use crate::error::AppResult;
use crate::tree::reports::{AncestorEntry, DescendantReport, FamilyReport, ProfileReport};
use tauri::State;

#[tauri::command]
pub async fn report_profile(
    state: State<'_, AppState>,
    person_id: i64,
) -> AppResult<ProfileReport> {
    state.library().tree()?.report_profile(person_id)
}

#[tauri::command]
pub async fn report_family(state: State<'_, AppState>, family_id: i64) -> AppResult<FamilyReport> {
    state.library().tree()?.report_family(family_id)
}

#[tauri::command]
pub async fn report_ancestors(
    state: State<'_, AppState>,
    person_id: i64,
    generations: u32,
) -> AppResult<Vec<AncestorEntry>> {
    state
        .library()
        .tree()?
        .report_ancestors(person_id, generations)
}

#[tauri::command]
pub async fn report_descendants(
    state: State<'_, AppState>,
    person_id: i64,
    generations: u32,
) -> AppResult<DescendantReport> {
    state
        .library()
        .tree()?
        .report_descendants(person_id, generations)
}
