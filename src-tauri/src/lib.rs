//! Dzhins (Джинс) — family tree desktop app.
//!
//! The Rust side owns the tree files (SQLite), the list of trees on the start screen
//! and, in later steps, media, GEDCOM import/export and backups.

mod commands;
mod error;
mod library;
mod names;
mod recent;
mod tree;

use commands::AppState;
use library::Library;
use recent::{RECENT_FILE_NAME, RecentTrees};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let recent = match app.path().app_data_dir() {
                Ok(dir) => RecentTrees::load(dir.join(RECENT_FILE_NAME)),
                Err(error) => {
                    eprintln!("No app data folder, the list of trees is not saved: {error}");
                    RecentTrees::in_memory()
                }
            };
            app.manage(AppState::new(Library::new(recent)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_trees,
            commands::current_tree,
            commands::default_tree_folder,
            commands::create_tree,
            commands::open_tree,
            commands::close_tree,
            commands::rename_tree,
            commands::duplicate_tree,
            commands::trash_tree,
            commands::forget_tree,
            commands::reveal_tree,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Dzhins")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event
                && let Some(state) = app.try_state::<AppState>()
            {
                // Close the open tree cleanly (step 1.9 adds a backup here).
                if let Err(error) = state.library().close() {
                    eprintln!("Could not close the tree on exit: {error}");
                }
            }
        });
}
