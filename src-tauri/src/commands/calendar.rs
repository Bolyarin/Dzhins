//! The calendar (spec 6.15), `src/api/calendar.ts`.

use super::AppState;
use crate::error::AppResult;
use crate::tree::calendar::CalendarEntry;
use tauri::State;

#[tauri::command]
pub async fn calendar(
    state: State<'_, AppState>,
    months: Vec<u8>,
) -> AppResult<Vec<CalendarEntry>> {
    state.library().tree()?.calendar(&months)
}
