//! The relationship calculator (spec 7.3), `src/api/relationship.ts`.

use super::AppState;
use crate::error::AppResult;
use crate::tree::relationship::Relationship;
use tauri::State;

#[tauri::command]
pub async fn relationship(state: State<'_, AppState>, a: i64, b: i64) -> AppResult<Relationship> {
    state.library().tree()?.relationship(a, b)
}
