//! The list of trees shown on the start screen, most recently used first.
//!
//! Stored as JSON in the app's data folder (`%APPDATA%\com.dzhins.desktop\recent-trees.json`).
//! The list is a convenience: if the file is missing or damaged the app starts with an
//! empty list, and a failed save is logged but does not fail the operation.

use crate::error::AppResult;
use crate::names::same_path;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const RECENT_FILE_NAME: &str = "recent-trees.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub path: PathBuf,
    /// Milliseconds since the Unix epoch; `None` if never opened (e.g. a fresh duplicate).
    pub last_opened: Option<u64>,
}

#[derive(Serialize, Deserialize)]
struct RecentFile {
    version: u32,
    trees: Vec<RecentEntry>,
}

pub struct RecentTrees {
    /// Where the list is saved; `None` keeps it in memory only (tests).
    file: Option<PathBuf>,
    entries: Vec<RecentEntry>,
}

impl RecentTrees {
    pub fn in_memory() -> Self {
        Self {
            file: None,
            entries: Vec::new(),
        }
    }

    pub fn load(file: PathBuf) -> Self {
        let entries = match fs::read_to_string(&file) {
            Ok(text) => match serde_json::from_str::<RecentFile>(&text) {
                Ok(data) => data.trees,
                Err(error) => {
                    eprintln!("Ignoring damaged {}: {error}", file.display());
                    Vec::new()
                }
            },
            Err(_) => Vec::new(),
        };
        Self {
            file: Some(file),
            entries,
        }
    }

    pub fn entries(&self) -> &[RecentEntry] {
        &self.entries
    }

    /// Moves the tree to the top of the list and records when it was opened.
    pub fn mark_opened(&mut self, path: &Path, now: u64) {
        self.take(path);
        self.entries.insert(
            0,
            RecentEntry {
                path: path.to_path_buf(),
                last_opened: Some(now),
            },
        );
        self.persist();
    }

    /// Adds a tree at the top of the list without marking it as opened.
    pub fn add(&mut self, path: &Path) {
        let last_opened = self.take(path).and_then(|e| e.last_opened);
        self.entries.insert(
            0,
            RecentEntry {
                path: path.to_path_buf(),
                last_opened,
            },
        );
        self.persist();
    }

    pub fn remove(&mut self, path: &Path) {
        if self.take(path).is_some() {
            self.persist();
        }
    }

    /// Keeps the entry (and its place in the list) after the file was renamed.
    pub fn rename(&mut self, old: &Path, new: &Path) {
        if let Some(entry) = self.entries.iter_mut().find(|e| same_path(&e.path, old)) {
            entry.path = new.to_path_buf();
            self.persist();
        }
    }

    fn take(&mut self, path: &Path) -> Option<RecentEntry> {
        let index = self.entries.iter().position(|e| same_path(&e.path, path))?;
        Some(self.entries.remove(index))
    }

    fn persist(&self) {
        if let Err(error) = self.save() {
            eprintln!("Could not save the list of trees: {error}");
        }
    }

    fn save(&self) -> AppResult<()> {
        let Some(file) = &self.file else {
            return Ok(());
        };
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent)?;
        }
        let data = RecentFile {
            version: 1,
            trees: self.entries.clone(),
        };
        let json = serde_json::to_string_pretty(&data).map_err(std::io::Error::other)?;
        // Write next to it and swap, so a crash never leaves a half-written list.
        let temp = file.with_extension("json.tmp");
        fs::write(&temp, json)?;
        fs::rename(&temp, file)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn paths(list: &RecentTrees) -> Vec<&str> {
        list.entries()
            .iter()
            .map(|e| e.path.to_str().unwrap())
            .collect()
    }

    #[test]
    fn most_recently_opened_comes_first_without_duplicates() {
        let mut list = RecentTrees::in_memory();
        list.mark_opened(Path::new("a.dzhins"), 1);
        list.mark_opened(Path::new("b.dzhins"), 2);
        list.mark_opened(Path::new("a.dzhins"), 3);
        assert_eq!(paths(&list), ["a.dzhins", "b.dzhins"]);
        assert_eq!(list.entries()[0].last_opened, Some(3));
    }

    #[test]
    fn add_puts_a_tree_on_top_without_an_open_time() {
        let mut list = RecentTrees::in_memory();
        list.mark_opened(Path::new("a.dzhins"), 1);
        list.add(Path::new("copy.dzhins"));
        assert_eq!(paths(&list), ["copy.dzhins", "a.dzhins"]);
        assert_eq!(list.entries()[0].last_opened, None);
    }

    #[test]
    fn rename_keeps_the_place_and_time() {
        let mut list = RecentTrees::in_memory();
        list.mark_opened(Path::new("a.dzhins"), 1);
        list.mark_opened(Path::new("b.dzhins"), 2);
        list.rename(Path::new("a.dzhins"), Path::new("c.dzhins"));
        assert_eq!(paths(&list), ["b.dzhins", "c.dzhins"]);
        assert_eq!(list.entries()[1].last_opened, Some(1));
    }

    #[test]
    fn remove_forgets_a_tree() {
        let mut list = RecentTrees::in_memory();
        list.mark_opened(Path::new("a.dzhins"), 1);
        list.mark_opened(Path::new("b.dzhins"), 2);
        list.remove(Path::new("a.dzhins"));
        list.remove(Path::new("not-there.dzhins"));
        assert_eq!(paths(&list), ["b.dzhins"]);
    }

    #[test]
    fn survives_a_restart() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("data").join(RECENT_FILE_NAME);

        let mut list = RecentTrees::load(file.clone());
        assert!(list.entries().is_empty());
        list.mark_opened(Path::new("a.dzhins"), 1);
        list.add(Path::new("b.dzhins"));

        let reloaded = RecentTrees::load(file);
        assert_eq!(reloaded.entries(), list.entries());
    }

    #[test]
    fn a_damaged_file_gives_an_empty_list() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join(RECENT_FILE_NAME);
        fs::write(&file, "{ not json").unwrap();

        let mut list = RecentTrees::load(file.clone());
        assert!(list.entries().is_empty());

        // The next change overwrites the damaged file with a good one.
        list.mark_opened(Path::new("a.dzhins"), 1);
        assert_eq!(RecentTrees::load(file).entries().len(), 1);
    }
}
