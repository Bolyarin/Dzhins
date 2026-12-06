//! Statistics of the whole tree (spec 6.16), `src/api/statistics.ts`.

use super::AppState;
use crate::error::AppResult;
use crate::tree::statistics::Statistics;
use tauri::State;

#[tauri::command]
pub async fn statistics(state: State<'_, AppState>) -> AppResult<Statistics> {
    state.library().tree()?.statistics()
}
