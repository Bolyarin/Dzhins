//! Dzhins (Джинс) — family tree desktop app.
//!
//! The Rust side will own the tree files (SQLite/SQLCipher), media, GEDCOM import/export
//! and backups. For now (step 1.0) it only hosts the UI.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Dzhins");
}
