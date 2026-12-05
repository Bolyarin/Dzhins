//! Dzhins (Джинс) — family tree desktop app.
//!
//! The Rust side owns the tree files (SQLite) with the people, events, places and media
//! in them, undo/redo, the list of trees on the start screen, backups and GEDCOM import
//! and export.

mod backup;
mod commands;
mod error;
mod gedcom;
mod library;
mod media_protocol;
mod names;
mod recent;
mod tree;

use backup::{BACKUP_SETTINGS_FILE, BackupConfig};
use commands::AppState;
use library::Library;
use recent::{RECENT_FILE_NAME, RecentTrees};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(
            media_protocol::SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(media_protocol::respond(&app, &request));
                });
            },
        )
        .setup(|app| {
            // Copies of media opened in other programs by an earlier run.
            tree::media::clean_temp_root();
            let (recent, backups) = match app.path().app_data_dir() {
                Ok(dir) => (
                    RecentTrees::load(dir.join(RECENT_FILE_NAME)),
                    BackupConfig::load(dir.join(BACKUP_SETTINGS_FILE)),
                ),
                Err(error) => {
                    eprintln!("No app data folder, the list of trees is not saved: {error}");
                    (RecentTrees::in_memory(), BackupConfig::in_memory())
                }
            };
            app.manage(AppState::new(Library::new(recent, backups)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::trees::list_trees,
            commands::trees::current_tree,
            commands::trees::default_tree_folder,
            commands::trees::create_tree,
            commands::trees::open_tree,
            commands::trees::close_tree,
            commands::trees::rename_tree,
            commands::trees::duplicate_tree,
            commands::trees::trash_tree,
            commands::trees::forget_tree,
            commands::trees::reveal_tree,
            commands::trees::backup_settings,
            commands::trees::set_backup_settings,
            commands::trees::list_backups,
            commands::trees::restore_suggestion,
            commands::trees::restore_backup,
            commands::trees::take_backup_warning,
            commands::gedcom::gedcom_preview,
            commands::gedcom::import_gedcom,
            commands::gedcom::export_gedcom,
            commands::people::list_people,
            commands::people::get_person,
            commands::people::create_person,
            commands::people::update_person,
            commands::people::delete_person,
            commands::people::add_sample_people,
            commands::people::main_person,
            commands::people::set_main_person,
            commands::families::get_family,
            commands::families::update_family,
            commands::families::delete_family,
            commands::families::person_family,
            commands::families::add_relative,
            commands::families::ancestors,
            commands::families::descendants,
            commands::sources::list_sources,
            commands::sources::get_source,
            commands::sources::create_source,
            commands::sources::update_source,
            commands::sources::delete_source,
            commands::sources::list_repositories,
            commands::sources::get_repository,
            commands::sources::create_repository,
            commands::sources::update_repository,
            commands::sources::delete_repository,
            commands::places::list_places,
            commands::places::get_place,
            commands::places::create_place,
            commands::places::update_place,
            commands::places::delete_place,
            commands::places::custom_event_kinds,
            commands::media::list_media,
            commands::media::get_media,
            commands::media::owner_media,
            commands::media::store_media_file,
            commands::media::create_media,
            commands::media::update_media,
            commands::media::delete_media,
            commands::media::link_media,
            commands::media::unlink_media,
            commands::media::set_profile_photo,
            commands::media::media_link_targets,
            commands::media::open_media,
            commands::media::export_media,
            commands::people::history_state,
            commands::people::undo,
            commands::people::redo,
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
