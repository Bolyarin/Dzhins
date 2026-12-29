//! The trees the user works with: the start-screen list plus the one tree that is open.
//! The Tauri commands are thin wrappers around this, so the logic is testable without a UI.

use crate::backup::{self, BackupConfig, BackupInfo, BackupSettings};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::gedcom::package::TempFolder;
use crate::gedcom::{self, ImportOptions, ImportReport};
use crate::names::{same_path, tree_file_path, validate_tree_name};
use crate::recent::RecentTrees;
use crate::tree::copy::AddedTree;
use crate::tree::history::HistoryState;
use crate::tree::{TreeFile, now_millis, tree_name};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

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

/// A tree to be added into the open one (spec 8.3): a temporary copy of a `.dzhins` or
/// a GEDCOM file imported into a temporary tree. The chosen file is only read.
pub struct TreeToAdd {
    // Dropped in this order: Windows keeps the files of an open tree.
    tree: TreeFile,
    _folder: TempFolder,
    /// The name of the chosen file, without the extension.
    name: String,
    /// For GEDCOM.
    pub report: Option<ImportReport>,
}

impl TreeToAdd {
    /// `options` are for GEDCOM; without them the file is a `.dzhins`.
    pub fn prepare(path: &Path, options: Option<&ImportOptions>) -> AppResult<Self> {
        Self::prepare_in(TempFolder::new("add"), path, options)
    }

    fn prepare_in(
        folder: TempFolder,
        path: &Path,
        options: Option<&ImportOptions>,
    ) -> AppResult<Self> {
        ensure_exists(path)?;
        fs::create_dir_all(folder.path())?;
        let target = tree_file_path(folder.path(), "tree");
        let (tree, report) = match options {
            Some(options) => {
                let (tree, report) = gedcom::import(path, &target, options)?;
                (tree, Some(report))
            }
            None => {
                copy_read_only(path, &target)?;
                // Upgrades an older file format, with its backup in the same folder.
                (TreeFile::open(&target)?, None)
            }
        };
        Ok(Self {
            tree,
            _folder: folder,
            name: tree_name(path),
            report,
        })
    }
}

pub struct Library {
    recent: RecentTrees,
    open: Option<TreeFile>,
    trash: TrashFn,
    backups: BackupConfig,
    /// The last backup that failed, until the UI asks for it.
    backup_warning: Option<AppError>,
}

impl Library {
    pub fn new(recent: RecentTrees, backups: BackupConfig) -> Self {
        Self {
            recent,
            open: None,
            trash: |path| trash::delete(path).map_err(|e| e.to_string()),
            backups,
            backup_warning: None,
        }
    }

    #[cfg(test)]
    fn with_trash(recent: RecentTrees, trash: TrashFn) -> Self {
        Self {
            trash,
            ..Self::new(recent, BackupConfig::in_memory())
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

    /// Opens a tree that was just made (by the GEDCOM import) instead of the current one.
    pub fn adopt(&mut self, tree: TreeFile) -> AppResult<OpenTreeInfo> {
        self.switch_to(tree)
    }

    /// Closes the open tree. If it changed in this session it gets a backup first
    /// (spec 4.3); a failed backup does not stop the close, the UI is warned instead.
    pub fn close(&mut self) -> AppResult<()> {
        let Some(tree) = self.open.take() else {
            return Ok(());
        };
        if tree.has_changes()
            && let Err(error) = backup::back_up(&tree, &self.backups, chrono::Local::now())
        {
            eprintln!("Backup failed: {error}");
            self.backup_warning = Some(error);
        }
        tree.close()
    }

    pub fn backup_settings(&self) -> BackupSettings {
        self.backups.settings().clone()
    }

    pub fn set_backup_settings(&mut self, settings: BackupSettings) -> AppResult<()> {
        self.backups.set(settings)
    }

    /// The backups of a tree, newest first.
    pub fn list_backups(&self, tree: &Path) -> AppResult<Vec<BackupInfo>> {
        backup::list(tree, &self.backups)
    }

    /// The last backup that failed (once).
    pub fn take_backup_warning(&mut self) -> Option<AppError> {
        self.backup_warning.take()
    }

    /// Restores a backup as a new tree `<folder>\<name>.dzhins` and opens it. The
    /// backup and every other tree stay as they are.
    pub fn restore(&mut self, backup: &Path, folder: &Path, name: &str) -> AppResult<OpenTreeInfo> {
        let name = validate_tree_name(name)?;
        ensure_exists(backup)?;
        let target = tree_file_path(folder, &name);
        if target.exists() {
            return Err(already_exists(&target));
        }
        fs::create_dir_all(folder)?;
        copy_new_file(backup, &target)?;
        match TreeFile::open(&target) {
            Ok(tree) => self.switch_to(tree),
            Err(error) => {
                let _ = fs::remove_file(&target);
                Err(error)
            }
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
        backup::rename(&self.backups, path, &new_path);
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

    /// Saves some people of the open tree as a new tree `<folder>\<name>.dzhins` and adds
    /// it to the list (spec 4.4). The open tree stays open and does not change.
    pub fn save_part(&mut self, people: &[i64], folder: &Path, name: &str) -> AppResult<PathBuf> {
        let name = validate_tree_name(name)?;
        let source = self.tree()?;
        let path = tree_file_path(folder, &name);
        let mut target = TreeFile::create(&path)?;
        let copied = source.copy_people_to(people, &mut target);
        // Closed before the file is deleted: Windows keeps an open file.
        let closed = target.close();
        if let Err(error) = copied.and(closed) {
            let _ = fs::remove_file(&path);
            return Err(error);
        }
        self.recent.add(&path);
        Ok(path)
    }

    /// Whether the tree in `path` can be added into the open tree, which must be
    /// `expected`: the user may have opened another one in the meantime.
    pub fn check_can_add(&self, expected: &Path, path: &Path) -> AppResult<()> {
        if !self.is_open(expected) {
            return Err(no_tree_open());
        }
        if self.is_open(path) {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "a tree cannot be added into itself",
            ));
        }
        Ok(())
    }

    /// Adds a tree into the open one, which must still be `expected` (spec 8.3).
    pub fn add_tree(
        &mut self,
        expected: &Path,
        source: &TreeToAdd,
    ) -> AppResult<(AddedTree, HistoryState)> {
        if !self.is_open(expected) {
            return Err(no_tree_open());
        }
        let tree = self.tree_mut()?;
        let added = tree.add_tree(&source.tree, &source.name)?;
        Ok((added, tree.history_state()))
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

/// Copies a closed tree without writing to it or next to it; a tree open elsewhere is
/// refused, so the copy is never of a half-written file.
fn copy_read_only(source: &Path, target: &Path) -> AppResult<()> {
    let copied = Connection::open_with_flags(
        source,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .and_then(|conn| {
        conn.busy_timeout(Duration::ZERO)?;
        conn.execute("VACUUM INTO ?1", [target.to_string_lossy()])
    });
    match copied {
        Ok(_) => Ok(()),
        Err(error) if error.sqlite_error_code() == Some(rusqlite::ErrorCode::ReadOnly) => {
            // A crash left a journal, which SQLite must first write back into the file:
            // it does that in the copy when the copy is opened.
            if target.exists() {
                fs::remove_file(target)?;
            }
            copy_new_file(source, target)?;
            let journal = journal_of(source);
            if journal.is_file() {
                copy_new_file(&journal, &journal_of(target))?;
            }
            Ok(())
        }
        Err(error) => Err(error.into()),
    }
}

/// The rollback journal of SQLite: "<file>-journal".
fn journal_of(path: &Path) -> PathBuf {
    let mut name = OsString::from(path);
    name.push("-journal");
    name.into()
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
    fn saves_some_people_as_a_new_tree() {
        use crate::tree::people::tests::person;
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        let error = lib.save_part(&[1], dir.path(), "part").unwrap_err();
        assert_eq!(error.code, ErrorCode::NoTreeOpen);

        let info = lib.create(dir.path(), "whole").unwrap();
        let tree = lib.tree_mut().unwrap();
        let [ivan, maria] =
            ["Иван", "Мария"].map(|given| tree.create_person(person(given, "Желев")).unwrap());
        tree.set_main_person(Some(ivan)).unwrap();
        lib.close().unwrap();
        lib.open(Path::new(&info.path)).unwrap();

        let path = lib.save_part(&[ivan], dir.path(), " part ").unwrap();
        lib.save_part(&[maria], dir.path(), "other").unwrap();
        assert_eq!(path, dir.path().join("part.dzhins"));
        // The old tree is still open and has no changes to back up.
        assert_eq!(lib.current().unwrap().unwrap().path, info.path);
        assert!(!lib.tree().unwrap().has_changes());
        assert_eq!(lib.tree().unwrap().list_people().unwrap().len(), 2);
        let mut listed = names(&lib);
        listed.sort();
        assert_eq!(listed, ["other", "part", "whole"]);

        // The main person goes along only when chosen.
        for (name, given, main) in [("part", "Иван", true), ("other", "Мария", false)] {
            lib.open(&dir.path().join(format!("{name}.dzhins")))
                .unwrap();
            let people = lib.tree().unwrap().list_people().unwrap();
            assert_eq!(people.len(), 1);
            assert_eq!(people[0].name.given, given);
            let expected = main.then_some(people[0].id);
            assert_eq!(lib.tree().unwrap().main_person().unwrap(), expected);
        }
    }

    #[test]
    fn a_part_that_cannot_be_saved_leaves_nothing_behind() {
        use crate::tree::people::tests::person;
        let dir = TempDir::new().unwrap();
        let mut lib = library();
        lib.create(dir.path(), "whole").unwrap();
        let tree = lib.tree_mut().unwrap();
        let ivan = tree.create_person(person("Иван", "")).unwrap();
        let taken = dir.path().join("taken.dzhins");
        fs::write(&taken, "precious").unwrap();

        let mut code =
            |people: &[i64], name: &str| lib.save_part(people, dir.path(), name).unwrap_err().code;
        assert_eq!(code(&[ivan], "a/b"), ErrorCode::InvalidName);
        assert_eq!(code(&[ivan], "taken"), ErrorCode::AlreadyExists);
        assert_eq!(code(&[ivan], "whole"), ErrorCode::AlreadyExists);
        assert_eq!(code(&[], "part"), ErrorCode::InvalidInput);
        assert_eq!(code(&[ivan, 999], "part"), ErrorCode::RecordNotFound);
        assert_eq!(fs::read(&taken).unwrap(), b"precious");
        assert!(!dir.path().join("part.dzhins").exists());
        assert_eq!(names(&lib), ["whole"]);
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

    // ---- backups (spec 4.3) ------------------------------------------------------

    /// A library with backups kept (and a second folder, if given).
    fn library_with_backups(second: Option<&Path>) -> Library {
        let mut backups = BackupConfig::in_memory();
        backups
            .set(BackupSettings {
                keep: 10,
                second_folder: second.map(|folder| folder.to_string_lossy().into_owned()),
            })
            .unwrap();
        Library {
            backups,
            ..library()
        }
    }

    /// Makes a change, so the session counts as changed.
    fn change(lib: &mut Library, given: &str) {
        lib.tree_mut()
            .unwrap()
            .create_person(crate::tree::people::tests::person(given, "Тестов"))
            .unwrap();
    }

    fn files(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder)
            .map(|entries| {
                entries
                    .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    #[test]
    fn after_twelve_changed_sessions_there_are_ten_backups() {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        let info = lib.create(dir.path(), "Желеви").unwrap();
        let path = PathBuf::from(&info.path);
        for session in 0..12 {
            if session > 0 {
                lib.open(&path).unwrap();
            }
            change(&mut lib, &format!("Човек {session}"));
            lib.close().unwrap();
            // Distinct modification times for the rotation, on every file system.
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        let folder = dir.path().join("Желеви - резервни копия");
        let backups = files(&folder);
        assert_eq!(backups.len(), 10, "{backups:?}");
        assert!(
            backups
                .iter()
                .all(|name| backup::is_automatic_backup("Желеви", name))
        );
        assert_eq!(lib.take_backup_warning(), None);

        // The newest copy has all 12 people.
        let newest = lib.list_backups(&path).unwrap().remove(0);
        let copy = TreeFile::open(Path::new(&newest.path)).unwrap();
        assert_eq!(copy.list_people().unwrap().len(), 12);
        copy.close().unwrap();
    }

    #[test]
    fn a_session_without_changes_makes_no_backup() {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        let info = lib.create(dir.path(), "Желеви").unwrap();
        lib.close().unwrap();
        lib.open(Path::new(&info.path)).unwrap();
        lib.close().unwrap();
        assert!(!dir.path().join("Желеви - резервни копия").exists());
    }

    #[test]
    fn opening_another_tree_backs_up_the_one_that_changed() {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        lib.create(dir.path(), "first").unwrap();
        change(&mut lib, "Иван");
        lib.create(dir.path(), "second").unwrap();
        assert_eq!(files(&dir.path().join("first - резервни копия")).len(), 1);
    }

    #[test]
    fn the_second_folder_gets_the_same_copies() {
        let dir = TempDir::new().unwrap();
        let second = TempDir::new().unwrap();
        let mut lib = library_with_backups(Some(second.path()));
        let info = lib.create(dir.path(), "Желеви").unwrap();
        change(&mut lib, "Иван");
        lib.close().unwrap();

        let main = files(&dir.path().join("Желеви - резервни копия"));
        let copies = files(&second.path().join("Желеви - резервни копия"));
        assert_eq!(main.len(), 1);
        assert_eq!(main, copies);
        let listed = lib.list_backups(Path::new(&info.path)).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed.iter().filter(|b| b.in_second_folder).count(), 1);
    }

    #[test]
    fn a_failed_backup_still_closes_the_tree_and_warns() {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        let info = lib.create(dir.path(), "Желеви").unwrap();
        change(&mut lib, "Иван");
        // A file where the backup folder should be: the folder cannot be made.
        fs::write(dir.path().join("Желеви - резервни копия"), b"in the way").unwrap();
        lib.close().unwrap();
        assert_eq!(lib.current().unwrap(), None);
        let warning = lib.take_backup_warning().unwrap();
        assert_eq!(warning.code, ErrorCode::BackupFolder);
        assert_eq!(warning.message.matches("резервни копия").count(), 1);
        assert_eq!(lib.take_backup_warning(), None, "only once");
        // The tree is closed and unlocked.
        lib.open(Path::new(&info.path)).unwrap();
    }

    #[test]
    fn a_restored_backup_is_a_new_tree_with_the_old_data() {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        let info = lib.create(dir.path(), "Желеви").unwrap();
        change(&mut lib, "Иван");
        lib.close().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        lib.open(Path::new(&info.path)).unwrap();
        change(&mut lib, "Петър");
        lib.close().unwrap();

        // The older copy has only Иван.
        let backups = lib.list_backups(Path::new(&info.path)).unwrap();
        assert_eq!(backups.len(), 2);
        let older = PathBuf::from(&backups[1].path);
        let suggestion = backup::suggest_restore(&older);
        assert_eq!(suggestion.tree_name, "Желеви");
        assert_eq!(suggestion.folder, display(dir.path()));

        let restored = lib
            .restore(
                &older,
                Path::new(&suggestion.folder),
                "Желеви (възстановено)",
            )
            .unwrap();
        assert_eq!(restored.name, "Желеви (възстановено)");
        let people = lib.tree().unwrap().list_people().unwrap();
        assert_eq!(people.len(), 1);
        assert_eq!(people[0].name.given, "Иван");
        assert_eq!(names(&lib)[0], "Желеви (възстановено)");
        assert!(older.is_file(), "the backup stays");

        // An existing name is refused; so is a file that is not a tree.
        let error = lib.restore(&older, dir.path(), "Желеви").unwrap_err();
        assert_eq!(error.code, ErrorCode::AlreadyExists);
        let junk = dir.path().join("junk.dzhins");
        fs::write(&junk, "not a tree ".repeat(500)).unwrap();
        let error = lib.restore(&junk, dir.path(), "Боклук").unwrap_err();
        assert_eq!(error.code, ErrorCode::NotATree);
        assert!(!dir.path().join("Боклук.dzhins").exists());
    }

    #[test]
    fn renaming_a_tree_renames_its_backups() {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        let info = lib.create(dir.path(), "Желеви").unwrap();
        change(&mut lib, "Иван");
        lib.close().unwrap();

        let new_path = lib.rename(Path::new(&info.path), "Петрови").unwrap();
        assert!(!dir.path().join("Желеви - резервни копия").exists());
        let renamed = files(&dir.path().join("Петрови - резервни копия"));
        assert_eq!(renamed.len(), 1);
        assert!(
            backup::is_automatic_backup("Петрови", &renamed[0]),
            "{renamed:?}"
        );
        assert_eq!(lib.list_backups(&new_path).unwrap().len(), 1);
    }

    /// A tree as v0.3.0 made it (schema 13).
    fn make_version_13(path: &Path) {
        let mut conn = rusqlite::Connection::open(path).unwrap();
        conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")
            .unwrap();
        crate::tree::schema::migrate(&mut conn, &crate::tree::schema::MIGRATIONS[..13]).unwrap();
        conn.execute_batch(
            "INSERT INTO person (id, sex, created_at, updated_at)
             VALUES (1, 'male', 0, 0), (2, 'male', 0, 0);
             INSERT INTO event (id, person_id, kind, description) VALUES (1, 1, 'birth', 'о');
             INSERT INTO family (id, partner1_id) VALUES (1, 1);
             INSERT INTO family_child (family_id, person_id) VALUES (1, 2);",
        )
        .unwrap();
        conn.pragma_update(None, "application_id", crate::tree::APPLICATION_ID)
            .unwrap();
    }

    #[test]
    fn opening_an_older_file_format_makes_a_copy_first() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("Старо.dzhins");
        make_version_13(&path);
        let mut lib = library_with_backups(None);
        lib.open(&path).unwrap();
        let backups = lib.list_backups(&path).unwrap();
        assert_eq!(backups.len(), 1);
        assert!(backups[0].before_upgrade);
        assert!(backups[0].file_name.ends_with(" преди обновяване.dzhins"));
        let old = rusqlite::Connection::open(&backups[0].path).unwrap();
        let version: u32 = old
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, 13, "the copy keeps the old format");

        // Opening again (already upgraded) makes no more copies.
        lib.close().unwrap();
        let new = rusqlite::Connection::open(&path).unwrap();
        let (description, both): (String, bool) = new
            .query_row("SELECT description, both_rites FROM event", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!((description.as_str(), both), ("о", false));
        drop(new);
        lib.open(&path).unwrap();
        assert_eq!(lib.list_backups(&path).unwrap().len(), 1);

        // The families are there, and clans pass through them.
        let tree = lib.tree_mut().unwrap();
        let clan = crate::tree::clans::ClanData {
            name: "Желеви".into(),
            color: "green".into(),
            note: String::new(),
        };
        tree.create_clan(clan, Some(1)).unwrap();
        assert_eq!(tree.clans().unwrap().people[&2][0].founder, Some(1));
    }

    // ---- adding a tree into the open one (spec 8.3) ------------------------------

    use crate::tree::duplicates::{DuplicateKind, DuplicatePair};
    use crate::tree::merge::{MergeBoth, MergeSide, PersonMerge};
    use crate::tree::people::tests::person;

    /// A folder with the open tree "Наши" and Иван Петров in it, and another folder.
    fn open_tree() -> (TempDir, TempDir, Library, PathBuf) {
        let dir = TempDir::new().unwrap();
        let mut lib = library_with_backups(None);
        let info = lib.create(dir.path(), "Наши").unwrap();
        let mut ivan = person("Иван", "Петров");
        ivan.note = "<p>Наша бележка</p>".into();
        lib.tree_mut().unwrap().create_person(ivan).unwrap();
        (dir, TempDir::new().unwrap(), lib, PathBuf::from(info.path))
    }

    fn gedcom_options() -> ImportOptions {
        ImportOptions {
            encoding: None,
            split_patronymic: false,
            language: "bg".into(),
        }
    }

    fn add(
        lib: &mut Library,
        tree: &Path,
        path: &Path,
        options: Option<&ImportOptions>,
    ) -> AppResult<AddedTree> {
        lib.check_can_add(tree, path)?;
        let source = TreeToAdd::prepare(path, options)?;
        Ok(lib.add_tree(tree, &source)?.0)
    }

    fn people(lib: &Library) -> usize {
        lib.tree().unwrap().list_people().unwrap().len()
    }

    /// Preparing the file fails with `code`, writes nothing and leaves no temporary files.
    fn assert_refused(path: &Path, options: Option<&ImportOptions>, code: ErrorCode) {
        let bytes = fs::read(path).ok();
        let around = files(path.parent().unwrap());
        let folder = TempFolder::new("add");
        let temp = folder.path().to_path_buf();
        let error = TreeToAdd::prepare_in(folder, path, options).err().unwrap();
        assert_eq!(error.code, code, "{error}");
        assert!(!temp.exists());
        assert_eq!(fs::read(path).ok(), bytes);
        assert_eq!(files(path.parent().unwrap()), around);
    }

    /// Adds the file, which has Иван Петров and one more person, merges the two Ivans
    /// and undoes both.
    fn add_merge_and_undo(file: &Path, options: Option<&ImportOptions>, dir: &TempDir) {
        let (_dir, _, mut lib, tree) = open_tree();
        let bytes = fs::read(file).unwrap();
        let around = files(dir.path());
        let added = add(&mut lib, &tree, file, options).unwrap();
        assert_eq!((added.people, added.last.person), (2, 1));
        assert_eq!(people(&lib), 3);
        assert_eq!(fs::read(file).unwrap(), bytes, "the file is the same");
        assert_eq!(files(dir.path()), around, "nothing new next to it");

        let backups = lib.list_backups(&tree).unwrap();
        assert_eq!(backups.len(), 1);
        assert!(backups[0].before_add && !backups[0].before_merge);
        assert!(backups[0].file_name.ends_with(" преди добавяне.dzhins"));
        let copy = TreeFile::open(Path::new(&backups[0].path)).unwrap();
        assert_eq!(copy.list_people().unwrap().len(), 1);
        copy.close().unwrap();

        let open = lib.tree_mut().unwrap();
        let pairs = open.duplicates(DuplicateKind::Person).unwrap();
        let [DuplicatePair { first, second }] = pairs[..] else {
            panic!("{pairs:?}");
        };
        assert!(first <= added.last.person && added.last.person < second);
        let choice = PersonMerge {
            name: MergeSide::Keep,
            sex: MergeSide::Other,
            living: MergeSide::Keep,
            photo: MergeSide::Keep,
            note: MergeBoth::Both,
            birth: MergeBoth::Other,
            death: MergeBoth::Keep,
        };
        open.merge_people(first, second, choice).unwrap();
        let merged = open.get_person(first).unwrap();
        assert!(merged.data.note.contains("Наша бележка"));
        assert!(merged.data.note.contains("Тяхна бележка"));
        assert_eq!(merged.data.events.len(), 1);
        assert_eq!(open.list_people().unwrap().len(), 2);

        assert!(open.undo().unwrap());
        assert_eq!(open.list_people().unwrap().len(), 3);
        assert!(open.undo().unwrap());
        assert_eq!(open.list_people().unwrap().len(), 1);
        assert!(open.duplicates(DuplicateKind::Person).unwrap().is_empty());
        assert_eq!(open.list_places().unwrap().len(), 0);
    }

    const GED: &str = "0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n\
        0 @I1@ INDI\n1 NAME Иван /Петров/\n1 SEX M\n1 NOTE Тяхна бележка\n\
        1 BIRT\n2 DATE 1901\n2 PLAC Баня\n\
        0 @I2@ INDI\n1 NAME Мария /Колева/\n1 SEX F\n0 TRLR\n";

    #[test]
    fn adds_a_gedcom_file_and_merges_a_pair() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("Петрови.ged");
        fs::write(&file, GED).unwrap();
        add_merge_and_undo(&file, Some(&gedcom_options()), &dir);
        let source = TreeToAdd::prepare(&file, Some(&gedcom_options())).unwrap();
        assert_eq!(source.report.as_ref().unwrap().people, 2);
        assert_eq!(source.name, "Петрови");
    }

    #[test]
    fn adds_a_tree_file_and_merges_a_pair() {
        let dir = TempDir::new().unwrap();
        let ged = dir.path().join("a.ged");
        fs::write(&ged, GED).unwrap();
        let file = dir.path().join("Петрови.dzhins");
        let (tree, _) = gedcom::import(&ged, &file, &gedcom_options()).unwrap();
        tree.close().unwrap();
        add_merge_and_undo(&file, None, &dir);
    }

    #[test]
    fn adds_a_tree_of_an_older_version_without_changing_it() {
        let (_dir, other, mut lib, tree) = open_tree();
        let old = other.path().join("Старо.dzhins");
        make_version_13(&old);
        let bytes = fs::read(&old).unwrap();

        let added = add(&mut lib, &tree, &old, None).unwrap();
        assert_eq!((added.people, people(&lib)), (2, 3));
        assert_eq!(fs::read(&old).unwrap(), bytes);
        assert_eq!(files(other.path()), ["Старо.dzhins"]);
        // Only the copy of the open tree, not one of the temporary tree.
        assert_eq!(lib.list_backups(&tree).unwrap().len(), 1);
        let label = lib.tree().unwrap().history_state().undo.unwrap();
        assert_eq!(label.subject, "Старо");
    }

    #[test]
    fn the_temporary_files_are_deleted_after_the_add() {
        let (_dir, other, mut lib, tree) = open_tree();
        let old = other.path().join("Старо.dzhins");
        make_version_13(&old);
        let source = TreeToAdd::prepare(&old, None).unwrap();
        let temp = source._folder.path().to_path_buf();
        assert!(temp.is_dir());
        lib.add_tree(&tree, &source).unwrap();
        drop(source);
        assert!(!temp.exists());
    }

    #[test]
    fn files_that_cannot_be_added_are_refused_and_stay_as_they_are() {
        let dir = TempDir::new().unwrap();
        let path = |name: &str| dir.path().join(name);
        assert_refused(&path("няма.dzhins"), None, ErrorCode::NotFound);

        fs::write(path("junk.dzhins"), "not a tree ".repeat(500)).unwrap();
        assert_refused(&path("junk.dzhins"), None, ErrorCode::NotATree);
        fs::write(path("empty.dzhins"), "").unwrap();
        assert_refused(&path("empty.dzhins"), None, ErrorCode::NotATree);
        assert_refused(
            &path("junk.dzhins"),
            Some(&gedcom_options()),
            ErrorCode::NotGedcom,
        );

        make_version_13(&path("new.dzhins"));
        let conn = Connection::open(path("new.dzhins")).unwrap();
        conn.pragma_update(None, "user_version", 9999).unwrap();
        conn.close().unwrap();
        assert_refused(&path("new.dzhins"), None, ErrorCode::TooNew);

        // Open in another window.
        let locked = TreeFile::create(&path("locked.dzhins")).unwrap();
        let error = TreeToAdd::prepare(&path("locked.dzhins"), None)
            .err()
            .unwrap();
        assert_eq!(error.code, ErrorCode::InUse);
        locked.close().unwrap();
        TreeToAdd::prepare(&path("locked.dzhins"), None).unwrap();
    }

    #[test]
    fn a_file_left_by_a_crash_is_repaired_only_in_the_copy() {
        let dir = TempDir::new().unwrap();
        let whole = dir.path().join("цяло.dzhins");
        make_version_13(&whole);
        let conn = Connection::open(&whole).unwrap();
        conn.execute_batch(
            "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
             INSERT INTO place (kind, name, note) SELECT 'town', 'преди ' || i, '' FROM n;
             PRAGMA cache_size = 5;
             BEGIN;
             UPDATE place SET name = 'по средата ' || id;",
        )
        .unwrap();
        // The file and its journal as they are in the middle of the change.
        let crashed_dir = TempDir::new().unwrap();
        let crashed = crashed_dir.path().join("срив.dzhins");
        fs::copy(&whole, &crashed).unwrap();
        fs::copy(journal_of(&whole), journal_of(&crashed)).unwrap();
        conn.execute_batch("ROLLBACK").unwrap();
        let bytes = || {
            let read = |path: &Path| fs::read(path).unwrap();
            (read(&crashed), read(&journal_of(&crashed)))
        };
        let before = bytes();
        assert_ne!(before.0, fs::read(&whole).unwrap(), "half written");

        let source = TreeToAdd::prepare(&crashed, None).unwrap();
        let places = source.tree.list_places().unwrap();
        assert_eq!(places.len(), 2000);
        assert!(places.iter().all(|place| place.name.starts_with("преди")));
        assert_eq!(bytes(), before);
        assert_eq!(files(crashed_dir.path()).len(), 2);
    }

    #[test]
    fn only_the_tree_that_was_open_gets_the_added_one() {
        let (dir, other, mut lib, tree) = open_tree();
        let old = other.path().join("Старо.dzhins");
        make_version_13(&old);
        let error = lib.check_can_add(&tree, &tree).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);

        let source = TreeToAdd::prepare(&old, None).unwrap();
        lib.create(dir.path(), "Друго").unwrap();
        let code = |result: AppResult<_>| result.err().unwrap().code;
        assert_eq!(code(lib.add_tree(&tree, &source)), ErrorCode::NoTreeOpen);
        assert_eq!(people(&lib), 0);
        lib.close().unwrap();
        assert_eq!(code(lib.add_tree(&tree, &source)), ErrorCode::NoTreeOpen);
        assert_eq!(
            lib.check_can_add(&tree, &old).unwrap_err().code,
            ErrorCode::NoTreeOpen
        );
    }

    #[test]
    fn renaming_a_tree_keeps_the_copies_from_before_adding() {
        let (_dir, other, mut lib, tree) = open_tree();
        let old = other.path().join("Старо.dzhins");
        make_version_13(&old);
        add(&mut lib, &tree, &old, None).unwrap();
        lib.close().unwrap();
        let renamed = lib.rename(&tree, "Нови").unwrap();
        let backups = lib.list_backups(&renamed).unwrap();
        assert_eq!(backups.iter().filter(|b| b.before_add).count(), 1);
    }

    #[test]
    fn renaming_a_tree_renames_the_copies_from_before_a_merge() {
        let (_dir, _other, mut lib, tree) = open_tree();
        let open = lib.tree_mut().unwrap();
        let keep = open.create_person(person("Мария", "")).unwrap();
        let other = open.create_person(person("Мария", "")).unwrap();
        let choice = PersonMerge {
            name: MergeSide::Keep,
            sex: MergeSide::Keep,
            living: MergeSide::Keep,
            photo: MergeSide::Keep,
            birth: MergeBoth::Keep,
            death: MergeBoth::Keep,
            note: MergeBoth::Keep,
        };
        open.merge_people(keep, other, choice).unwrap();
        lib.close().unwrap();
        let renamed = lib.rename(&tree, "Нови").unwrap();
        let backups = lib.list_backups(&renamed).unwrap();
        let merges: Vec<_> = backups.iter().filter(|b| b.before_merge).collect();
        assert_eq!(merges.len(), 1);
        assert!(merges[0].file_name.starts_with("Нови "));
        assert!(merges[0].file_name.ends_with(" преди сливане.dzhins"));
    }
}
