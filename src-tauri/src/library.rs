//! The trees the user works with: the start-screen list plus the one tree that is open.
//! The Tauri commands are thin wrappers around this, so the logic is testable without a UI.

use crate::error::{AppError, AppResult, ErrorCode};
use crate::names::{same_path, tree_file_path, validate_tree_name};
use crate::recent::RecentTrees;
use crate::tree::{TreeFile, now_millis, tree_name};
use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

/// Moves a file to the recycle bin. Replaceable so tests don't touch the real one.
pub type TrashFn = fn(&Path) -> Result<(), String>;

/// A row of the start screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeListItem {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub last_opened: Option<u64>,
    /// False when the file was moved or deleted outside the app.
    pub exists: bool,
    pub is_open: bool,
}

/// The tree that is open right now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTreeInfo {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub schema_version: u32,
}

pub struct Library {
    recent: RecentTrees,
    open: Option<TreeFile>,
    trash: TrashFn,
}

impl Library {
    pub fn new(recent: RecentTrees) -> Self {
        Self {
            recent,
            open: None,
            trash: |path| trash::delete(path).map_err(|e| e.to_string()),
        }
    }

    #[cfg(test)]
    fn with_trash(recent: RecentTrees, trash: TrashFn) -> Self {
        Self {
            trash,
            ..Self::new(recent)
        }
    }

    pub fn list(&self) -> Vec<TreeListItem> {
        self.recent
            .entries()
            .iter()
            .map(|entry| TreeListItem {
                path: display(&entry.path),
                name: tree_name(&entry.path),
                folder: entry.path.parent().map(display).unwrap_or_default(),
                last_opened: entry.last_opened,
                exists: entry.path.is_file(),
                is_open: self.is_open(&entry.path),
            })
            .collect()
    }

    pub fn current(&self) -> AppResult<Option<OpenTreeInfo>> {
        self.open.as_ref().map(info).transpose()
    }

    /// The open tree, for reading.
    pub fn tree(&self) -> AppResult<&TreeFile> {
        self.open.as_ref().ok_or_else(no_tree_open)
    }

    /// The open tree, for changing.
    pub fn tree_mut(&mut self) -> AppResult<&mut TreeFile> {
        self.open.as_mut().ok_or_else(no_tree_open)
    }

    /// Creates `<folder>\<name>.dzhins` and opens it instead of the current tree.
    pub fn create(&mut self, folder: &Path, name: &str) -> AppResult<OpenTreeInfo> {
        let name = validate_tree_name(name)?;
        let tree = TreeFile::create(&tree_file_path(folder, &name))?;
        self.switch_to(tree)
    }

    /// Opens a tree instead of the current one. The current tree stays open if this fails.
    pub fn open(&mut self, path: &Path) -> AppResult<OpenTreeInfo> {
        if let Some(open) = &self.open
            && same_path(open.path(), path)
        {
            return info(open);
        }
        let tree = TreeFile::open(path)?;
        self.switch_to(tree)
    }

    pub fn close(&mut self) -> AppResult<()> {
        match self.open.take() {
            Some(tree) => tree.close(),
            None => Ok(()),
        }
    }

    /// Renames a (closed) tree's file in its folder. Returns the new path.
    pub fn rename(&mut self, path: &Path, new_name: &str) -> AppResult<PathBuf> {
        self.ensure_closed(path)?;
        let new_name = validate_tree_name(new_name)?;
        ensure_exists(path)?;
        let new_path = tree_file_path(parent(path), &new_name);
        // A case-only change ("желеви" -> "Желеви") is the same file on Windows.
        if new_path.exists() && !same_path(path, &new_path) {
            return Err(already_exists(&new_path));
        }
        fs::rename(path, &new_path)?;
        self.recent.rename(path, &new_path);
        Ok(new_path)
    }

    /// Copies a tree under a new name in the same folder and adds it to the list.
    pub fn duplicate(&mut self, path: &Path, new_name: &str) -> AppResult<PathBuf> {
        let new_name = validate_tree_name(new_name)?;
        ensure_exists(path)?;
        let new_path = tree_file_path(parent(path), &new_name);
        if new_path.exists() {
            return Err(already_exists(&new_path));
        }
        match &self.open {
            // The open tree is locked, so SQLite makes the copy.
            Some(open) if same_path(open.path(), path) => open.copy_to(&new_path)?,
            _ => copy_new_file(path, &new_path)?,
        }
        self.recent.add(&new_path);
        Ok(new_path)
    }

    /// Moves a (closed) tree's file to the recycle bin and removes it from the list.
    pub fn trash(&mut self, path: &Path) -> AppResult<()> {
        self.ensure_closed(path)?;
        ensure_exists(path)?;
        (self.trash)(path).map_err(|message| AppError::new(ErrorCode::Io, message))?;
        self.recent.remove(path);
        Ok(())
    }

    /// Removes a tree from the list; the file stays where it is.
    pub fn forget(&mut self, path: &Path) -> AppResult<()> {
        self.ensure_closed(path)?;
        self.recent.remove(path);
        Ok(())
    }

    fn switch_to(&mut self, tree: TreeFile) -> AppResult<OpenTreeInfo> {
        if let Err(error) = self.close() {
            eprintln!("Could not close the previous tree cleanly: {error}");
        }
        self.recent.mark_opened(tree.path(), now_millis());
        let info = info(&tree);
        self.open = Some(tree);
        info
    }

    fn is_open(&self, path: &Path) -> bool {
        self.open
            .as_ref()
            .is_some_and(|open| same_path(open.path(), path))
    }

    fn ensure_closed(&self, path: &Path) -> AppResult<()> {
        if self.is_open(path) {
            return Err(AppError::new(
                ErrorCode::TreeIsOpen,
                format!("{} is open", path.display()),
            ));
        }
        Ok(())
    }
}

fn info(tree: &TreeFile) -> AppResult<OpenTreeInfo> {
    Ok(OpenTreeInfo {
        path: display(tree.path()),
        name: tree.name(),
        folder: display(parent(tree.path())),
        schema_version: tree.schema_version()?,
    })
}

fn no_tree_open() -> AppError {
    AppError::new(ErrorCode::NoTreeOpen, "no tree is open")
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn parent(path: &Path) -> &Path {
    path.parent().unwrap_or(Path::new(""))
}

fn ensure_exists(path: &Path) -> AppResult<()> {
    if path.is_file() {
        Ok(())
    } else {
        Err(AppError::new(
            ErrorCode::NotFound,
            format!("{} does not exist", path.display()),
        ))
    }
}

fn already_exists(path: &Path) -> AppError {
    AppError::new(
        ErrorCode::AlreadyExists,
        format!("{} already exists", path.display()),
    )
}

/// Copies `from` to `to`, failing (instead of overwriting) if `to` exists.
fn copy_new_file(from: &Path, to: &Path) -> AppResult<()> {
    let mut source = File::open(from)?;
    let mut target = OpenOptions::new().write(true).create_new(true).open(to)?;
    let result = io::copy(&mut source, &mut target).and_then(|_| target.sync_all());
    if let Err(error) = result {
        drop(target);
        let _ = fs::remove_file(to);
        return Err(error.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn library() -> Library {
        Library::with_trash(RecentTrees::in_memory(), |path| {
            fs::remove_file(path).map_err(|e| e.to_string())
        })
    }

    fn names(library: &Library) -> Vec<String> {
        library.list().into_iter().map(|item| item.name).collect()
    }

    #[test]
    fn create_opens_the_new_tree_and_lists_it() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();

        let info = lib.create(dir.path(), "  Желеви ").unwrap();
        assert_eq!(info.name, "Желеви");
        assert_eq!(info.folder, display(dir.path()));
        assert!(info.path.ends_with("Желеви.dzhins"));
        assert_eq!(lib.current().unwrap(), Some(info));

        let list = lib.list();
        assert_eq!(list.len(), 1);
        assert!(list[0].exists && list[0].is_open);
        assert!(list[0].last_opened.is_some());
    }

    #[test]
    fn create_rejects_bad_names_and_existing_files() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        assert_eq!(
            lib.create(dir.path(), "a/b").unwrap_err().code,
            ErrorCode::InvalidName
        );
        lib.create(dir.path(), "Желеви").unwrap();
        lib.close().unwrap();
        assert_eq!(
            lib.create(dir.path(), "Желеви").unwrap_err().code,
            ErrorCode::AlreadyExists
        );
    }

    #[test]
    fn opening_another_tree_closes_the_current_one() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let first = lib.create(dir.path(), "first").unwrap();
        let second = lib.create(dir.path(), "second").unwrap();
        assert_eq!(lib.current().unwrap(), Some(second));
        assert_eq!(names(&lib), ["second", "first"]);

        // `first` was closed (unlocked), so it can be opened again.
        let reopened = lib.open(Path::new(&first.path)).unwrap();
        assert_eq!(reopened, first);
        assert_eq!(names(&lib), ["first", "second"]);
    }

    #[test]
    fn opening_the_open_tree_again_is_harmless() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "tree").unwrap();
        assert_eq!(lib.open(Path::new(&info.path)).unwrap(), info);
    }

    #[test]
    fn a_failed_open_keeps_the_current_tree() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "good").unwrap();
        let junk = dir.path().join("junk.dzhins");
        fs::write(&junk, "not a tree ".repeat(500)).unwrap();

        assert_eq!(lib.open(&junk).unwrap_err().code, ErrorCode::NotATree);
        assert_eq!(lib.current().unwrap(), Some(info));
        assert_eq!(names(&lib), ["good"]);
    }

    #[test]
    fn close_closes_the_tree() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "tree").unwrap();
        lib.close().unwrap();
        assert_eq!(lib.current().unwrap(), None);
        assert!(!lib.list()[0].is_open);
        // Unlocked: another program (here a plain TreeFile) can open it.
        TreeFile::open(Path::new(&info.path)).unwrap();
    }

    #[test]
    fn the_open_tree_is_reachable_only_while_open() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        assert_eq!(lib.tree().err().unwrap().code, ErrorCode::NoTreeOpen);
        assert_eq!(lib.tree_mut().err().unwrap().code, ErrorCode::NoTreeOpen);

        lib.create(dir.path(), "tree").unwrap();
        assert!(lib.tree().unwrap().list_people().unwrap().is_empty());
        lib.close().unwrap();
        assert_eq!(lib.tree().err().unwrap().code, ErrorCode::NoTreeOpen);
    }

    #[test]
    fn a_missing_file_stays_in_the_list_marked_as_missing() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "tree").unwrap();
        lib.close().unwrap();
        fs::remove_file(&info.path).unwrap();

        let list = lib.list();
        assert!(!list[0].exists);
        assert_eq!(
            lib.open(Path::new(&info.path)).unwrap_err().code,
            ErrorCode::NotFound
        );
    }

    #[test]
    fn rename_renames_the_file_and_keeps_its_place_in_the_list() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let old = lib.create(dir.path(), "old").unwrap();
        lib.create(dir.path(), "other").unwrap();

        let new_path = lib.rename(Path::new(&old.path), "Нов").unwrap();
        assert!(new_path.is_file());
        assert!(!Path::new(&old.path).exists());
        assert_eq!(names(&lib), ["other", "Нов"]);
        TreeFile::open(&new_path).unwrap();
    }

    #[test]
    fn rename_allows_changing_only_the_letter_case() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "желеви").unwrap();
        lib.close().unwrap();
        let new_path = lib.rename(Path::new(&info.path), "Желеви").unwrap();
        assert_eq!(tree_name(&new_path), "Желеви");
        assert_eq!(names(&lib), ["Желеви"]);
    }

    #[test]
    fn rename_refuses_the_open_tree_and_taken_names() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let a = lib.create(dir.path(), "a").unwrap();
        assert_eq!(
            lib.rename(Path::new(&a.path), "b").unwrap_err().code,
            ErrorCode::TreeIsOpen
        );
        lib.create(dir.path(), "b").unwrap();
        assert_eq!(
            lib.rename(Path::new(&a.path), "b").unwrap_err().code,
            ErrorCode::AlreadyExists
        );
        assert_eq!(
            lib.rename(Path::new(&a.path), "").unwrap_err().code,
            ErrorCode::InvalidName
        );
    }

    #[test]
    fn duplicate_copies_a_closed_tree() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let original = lib.create(dir.path(), "original").unwrap();
        lib.close().unwrap();

        let copy = lib.duplicate(Path::new(&original.path), "copy").unwrap();
        assert_eq!(names(&lib), ["copy", "original"]);
        assert_eq!(lib.list()[0].last_opened, None);
        TreeFile::open(&copy).unwrap();
    }

    #[test]
    fn duplicate_copies_the_open_tree() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let original = lib.create(dir.path(), "original").unwrap();

        let copy = lib.duplicate(Path::new(&original.path), "copy").unwrap();
        assert_eq!(lib.current().unwrap(), Some(original));
        TreeFile::open(&copy).unwrap();
    }

    #[test]
    fn duplicate_never_overwrites() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let a = lib.create(dir.path(), "a").unwrap();
        lib.close().unwrap();
        let taken = dir.path().join("b.dzhins");
        fs::write(&taken, b"keep me").unwrap();

        assert_eq!(
            lib.duplicate(Path::new(&a.path), "b").unwrap_err().code,
            ErrorCode::AlreadyExists
        );
        assert_eq!(fs::read(&taken).unwrap(), b"keep me");
    }

    #[test]
    fn trash_deletes_a_closed_tree_and_forgets_it() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "tree").unwrap();
        assert_eq!(
            lib.trash(Path::new(&info.path)).unwrap_err().code,
            ErrorCode::TreeIsOpen
        );

        lib.close().unwrap();
        lib.trash(Path::new(&info.path)).unwrap();
        assert!(!Path::new(&info.path).exists());
        assert!(lib.list().is_empty());
    }

    #[test]
    fn forget_keeps_the_file() {
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let info = lib.create(dir.path(), "tree").unwrap();
        assert_eq!(
            lib.forget(Path::new(&info.path)).unwrap_err().code,
            ErrorCode::TreeIsOpen
        );

        lib.close().unwrap();
        lib.forget(Path::new(&info.path)).unwrap();
        assert!(lib.list().is_empty());
        assert!(Path::new(&info.path).is_file());
    }
}
