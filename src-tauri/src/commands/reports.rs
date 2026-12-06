//! PDF reports (spec 7.4), `src/api/reports.ts`. The UI makes the PDF; these commands
//! give it the data and write and open the file.

use super::AppState;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::tree::reports::{AncestorEntry, DescendantReport, FamilyReport, ProfileReport};
use base64::Engine;
use std::path::Path;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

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

/// Only PDF files, by their full path, are written and opened here.
fn pdf_path(path: &str) -> AppResult<&Path> {
    let path = Path::new(path);
    let is_pdf = path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"));
    if is_pdf && path.is_absolute() {
        Ok(path)
    } else {
        Err(AppError::new(
            ErrorCode::InvalidInput,
            format!("not the full path of a PDF file: {}", path.display()),
        ))
    }
}

fn write_pdf(path: &str, pdf: &str) -> AppResult<()> {
    let path = pdf_path(path)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(pdf)
        .map_err(|error| AppError::new(ErrorCode::InvalidInput, error.to_string()))?;
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Writes a PDF the UI made (as base64) to the file the user chose.
#[tauri::command]
pub async fn save_report(path: String, pdf: String) -> AppResult<()> {
    write_pdf(&path, &pdf)
}

/// Opens a saved report in the program Windows uses for PDF files.
#[tauri::command]
pub async fn open_report(app: AppHandle, path: String) -> AppResult<()> {
    let path = pdf_path(&path)?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_only_pdf_files_given_by_their_full_path() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("Желеви - предци.pdf");
        let path = path.to_str().unwrap();
        write_pdf(path, "JVBERi0xLjM=").unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"%PDF-1.3");

        let text = dir.path().join("notes.txt");
        let code = |result: AppResult<()>| result.unwrap_err().code;
        assert_eq!(
            code(write_pdf(text.to_str().unwrap(), "AA==")),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(write_pdf("report.pdf", "AA==")),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(write_pdf(path, "not base64!")),
            ErrorCode::InvalidInput
        );
        assert!(!text.exists());
    }
}
