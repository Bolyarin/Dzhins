//! Tauri commands called by the UI (`src/api/*.ts`).
//!
//! The commands are `async` so that file work runs on a background thread
//! instead of blocking the window.

pub mod calendar;
pub mod checks;
pub mod clans;
pub mod duplicates;
pub mod exports;
pub mod families;
pub mod gedcom;
pub mod media;
pub mod people;
pub mod places;
pub mod relations;
pub mod relationship;
pub mod reports;
pub mod sources;
pub mod statistics;
pub mod tasks;
pub mod trees;

use crate::library::Library;
use std::sync::{Mutex, MutexGuard, PoisonError};

pub struct AppState(Mutex<Library>);

/// A tree file the app was started with (a double click on a `.dzhins`), until the
/// window asks for it.
pub struct LaunchFile(pub Mutex<Option<String>>);

/// The first `.dzhins` among the arguments of the app.
pub fn tree_argument(args: &[String]) -> Option<String> {
    args.iter()
        .skip(1)
        .find(|arg| arg.to_lowercase().ends_with(".dzhins"))
        .cloned()
}

impl AppState {
    pub fn new(library: Library) -> Self {
        Self(Mutex::new(library))
    }

    pub fn library(&self) -> MutexGuard<'_, Library> {
        // A panic while holding the lock must not make every later command fail.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::tree_argument;

    #[test]
    fn the_tree_file_among_the_arguments() {
        let args = |list: &[&str]| list.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        assert_eq!(
            tree_argument(&args(&[
                "C:\\Dzhins\\dzhins.exe",
                "D:\\Родове\\Желеви.DZHINS"
            ])),
            Some("D:\\Родове\\Желеви.DZHINS".into())
        );
        assert_eq!(tree_argument(&args(&["dzhins.exe", "--flag"])), None);
        // The program itself is never the file.
        assert_eq!(tree_argument(&args(&["x.dzhins"])), None);
    }
}
