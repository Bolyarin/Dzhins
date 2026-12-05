//! Commands for the GEDCOM import and export (`src/api/gedcom.ts`, spec 8.1 and 8.2).

use super::AppState;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::gedcom::encoding::TextEncoding;
use crate::gedcom::export::{ExportOptions, ExportReport};
use crate::gedcom::{self, ImportOptions, ImportPreview, ImportReport};
use crate::library::OpenTreeInfo;
use crate::names::{tree_file_path, validate_tree_name};
use serde::Serialize;
use std::path::Path;
use tauri::State;

/// The preview before the import: what is in the file.
#[tauri::command]
pub async fn gedcom_preview(
    path: String,
    encoding: Option<TextEncoding>,
) -> AppResult<ImportPreview> {
    gedcom::preview(Path::new(&path), encoding)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub tree: OpenTreeInfo,
    pub report: ImportReport,
}

/// Imports a file into a new tree `<folder>\<name>.dzhins` and opens it. The work is done
/// without holding the lock on the open tree, which stays usable until the end.
#[tauri::command]
pub async fn import_gedcom(
    state: State<'_, AppState>,
    path: String,
    folder: String,
    name: String,
    options: ImportOptions,
) -> AppResult<ImportResult> {
    let name = validate_tree_name(&name)?;
    let target = tree_file_path(Path::new(&folder), &name);
    if target.exists() {
        return Err(AppError::new(
            ErrorCode::AlreadyExists,
            format!("{} already exists", target.display()),
        ));
    }
    let (tree, report) = gedcom::import(Path::new(&path), &target, &options)?;
    let tree = state.library().adopt(tree)?;
    Ok(ImportResult { tree, report })
}

/// Exports the open tree to `path` (the file the user chose to save).
#[tauri::command]
pub async fn export_gedcom(
    state: State<'_, AppState>,
    path: String,
    options: ExportOptions,
) -> AppResult<ExportReport> {
    let library = state.library();
    gedcom::export::export(library.tree()?, Path::new(&path), &options)
}
