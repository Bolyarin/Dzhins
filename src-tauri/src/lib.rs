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
use commands::{LaunchFile, tree_argument};
use library::Library;
use recent::{RECENT_FILE_NAME, RecentTrees};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

/// The event that tells the window to open a tree file (a double click on a `.dzhins`
/// while the app runs).
const OPEN_TREE_FILE_EVENT: &str = "open-tree-file";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First, so that a second start only hands over its file and quits.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(path) = tree_argument(&args)
                && let Err(error) = app.emit(OPEN_TREE_FILE_EVENT, path)
            {
                eprintln!("Could not pass on the tree file: {error}");
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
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
            let args: Vec<String> = std::env::args().collect();
            app.manage(LaunchFile(Mutex::new(tree_argument(&args))));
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
            commands::trees::save_people_as_tree,
            commands::trees::add_tree,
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
            commands::trees::take_launch_file,
            commands::people::list_people,
            commands::people::extend_selection,
            commands::people::get_person,
            commands::people::create_person,
            commands::people::update_person,
            commands::people::delete_person,
            commands::people::add_sample_people,
            commands::people::main_person,
            commands::people::set_main_person,
            commands::people::tree_note,
            commands::people::set_tree_note,
            commands::families::get_family,
            commands::families::update_family,
            commands::families::delete_family,
            commands::families::person_family,
            commands::families::add_relative,
            commands::families::ancestors,
            commands::families::descendants,
            commands::families::whole_tree,
            commands::checks::check_tree,
            commands::checks::dismiss_issue,
            commands::checks::restore_issue,
            commands::duplicates::duplicates,
            commands::duplicates::mark_not_duplicates,
            commands::duplicates::merge_people,
            commands::duplicates::merge_places,
            commands::duplicates::merge_sources,
            commands::relationship::relationship,
            commands::calendar::calendar,
            commands::statistics::statistics,
            commands::reports::report_profile,
            commands::reports::report_family,
            commands::reports::report_ancestors,
            commands::reports::report_descendants,
            commands::tasks::list_tasks,
            commands::tasks::create_task,
            commands::tasks::update_task,
            commands::tasks::set_task_done,
            commands::tasks::delete_task,
            commands::exports::save_export,
            commands::exports::open_export,
            commands::relations::associations,
            commands::relations::add_association,
            commands::relations::update_association,
            commands::relations::delete_association,
            commands::relations::list_labels,
            commands::relations::create_label,
            commands::relations::update_label,
            commands::relations::delete_label,
            commands::relations::set_person_labels,
            commands::clans::clans,
            commands::clans::create_clan,
            commands::clans::update_clan,
            commands::clans::delete_clan,
            commands::clans::add_person_clan,
            commands::clans::remove_person_clan,
            commands::clans::preview_delete_person,
            commands::clans::preview_delete_family,
            commands::clans::preview_update_family,
            commands::families::timeline,
            commands::families::family_timeline,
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
            commands::places::place_events,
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
            commands::media::save_media,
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
