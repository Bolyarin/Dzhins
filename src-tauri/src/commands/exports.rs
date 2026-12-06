//! Files the UI makes, `src/api/exports.ts`: reports (spec 7.4) and charts (spec 7.5) as
//! PDF, PNG or SVG. The UI gives the file as base64; these commands write and open it.

use crate::error::{AppError, AppResult, ErrorCode};
use base64::Engine;
use std::path::Path;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

const KINDS: [&str; 3] = ["pdf", "png", "svg"];

/// Only these kinds of files, by their full path, are written and opened here.
fn export_path(path: &str) -> AppResult<&Path> {
    let path = Path::new(path);
    let known = path.extension().is_some_and(|extension| {
        KINDS
            .iter()
            .any(|kind| extension.eq_ignore_ascii_case(kind))
    });
    if known && path.is_absolute() {
        Ok(path)
    } else {
        Err(AppError::new(
            ErrorCode::InvalidInput,
            format!(
                "not the full path of a PDF, PNG or SVG file: {}",
                path.display()
            ),
        ))
    }
}

fn write_export(path: &str, data: &str) -> AppResult<()> {
    let path = export_path(path)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|error| AppError::new(ErrorCode::InvalidInput, error.to_string()))?;
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Writes a file the UI made (as base64) to the place the user chose.
#[tauri::command]
pub async fn save_export(path: String, data: String) -> AppResult<()> {
    write_export(&path, &data)
}

/// Opens a saved file in the program Windows uses for its type.
#[tauri::command]
pub async fn open_export(app: AppHandle, path: String) -> AppResult<()> {
    let path = export_path(&path)?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_only_pdf_png_and_svg_files_given_by_their_full_path() {
        let dir = tempfile::TempDir::new().unwrap();
        let pdf = dir.path().join("Желеви - предци.pdf");
        let pdf = pdf.to_str().unwrap();
        write_export(pdf, "JVBERi0xLjM=").unwrap();
        assert_eq!(std::fs::read(pdf).unwrap(), b"%PDF-1.3");
        let svg = dir.path().join("Предци.SVG");
        write_export(svg.to_str().unwrap(), "PHN2Zy8+").unwrap();
        assert_eq!(std::fs::read(&svg).unwrap(), b"<svg/>");

        let text = dir.path().join("notes.txt");
        let code = |result: AppResult<()>| result.unwrap_err().code;
        assert_eq!(
            code(write_export(text.to_str().unwrap(), "AA==")),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(write_export("report.pdf", "AA==")),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(write_export(pdf, "not base64!")),
            ErrorCode::InvalidInput
        );
        assert!(!text.exists());
    }
}
