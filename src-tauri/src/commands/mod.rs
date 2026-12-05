//! Tauri commands called by the UI (`src/api/*.ts`).
//!
//! The commands are `async` so that file work runs on a background thread
//! instead of blocking the window.

pub mod families;
pub mod gedcom;
pub mod media;
pub mod people;
pub mod places;
pub mod sources;
pub mod trees;

use crate::library::Library;
use std::sync::{Mutex, MutexGuard, PoisonError};

pub struct AppState(Mutex<Library>);

impl AppState {
    pub fn new(library: Library) -> Self {
        Self(Mutex::new(library))
    }

    pub fn library(&self) -> MutexGuard<'_, Library> {
        // A panic while holding the lock must not make every later command fail.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
