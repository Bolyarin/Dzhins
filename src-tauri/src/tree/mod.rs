//! One family tree = one `.dzhins` file (an SQLite database).
//!
//! While a tree is open its file stays locked (`locking_mode = EXCLUSIVE`), so a second
//! window or program cannot open and change it at the same time.

/// An enum stored as text. The same text is used in the database and in JSON.
/// Defined before the modules below so that all of them can use it.
macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, ::serde::Serialize, ::serde::Deserialize)]
        pub enum $name {
            $(#[serde(rename = $text)] $variant),+
        }

        impl $name {
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }

            pub fn parse(text: &str) -> $crate::error::AppResult<Self> {
                match text {
                    $($text => Ok(Self::$variant),)+
                    other => Err($crate::error::AppError::new(
                        $crate::error::ErrorCode::Database,
                        format!("unknown {} {other:?}", stringify!($name)),
                    )),
                }
            }
        }

        impl From<$name> for ::rusqlite::types::Value {
            fn from(value: $name) -> ::rusqlite::types::Value {
                ::rusqlite::types::Value::Text(value.as_str().to_string())
            }
        }
    };
}

pub mod associations;
pub mod branch;
pub mod calendar;
pub mod charts;
pub mod checks;
pub mod clans;
pub mod connections;
pub mod copy;
pub mod dates;
pub mod duplicates;
pub mod events;
pub mod exchange;
pub mod families;
pub mod history;
pub mod labels;
pub mod media;
pub mod merge;
pub mod people;
pub mod places;
pub mod relationship;
pub mod reports;
pub mod sample;
pub mod schema;
pub mod sources;
pub mod statistics;
pub mod tasks;
pub mod timeline;

use crate::error::{AppError, AppResult, ErrorCode};
use history::{ChangeLabel, Edit, History, HistoryState};
use rusqlite::{Connection, OpenFlags};
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// File extension of tree files (without the dot).
pub const TREE_EXTENSION: &str = "dzhins";

/// Marks the file as a Dzhins tree (`PRAGMA application_id`, the ASCII bytes "DZHN").
pub const APPLICATION_ID: i32 = 0x445A_484E;

pub struct TreeFile {
    conn: Connection,
    path: PathBuf,
    /// Undo/redo for this session; dropped when the tree closes.
    history: History,
    /// Copies of media opened in other programs; deleted when the tree closes.
    temp_folder: Option<PathBuf>,
    /// Whether this session made the copy before merging duplicates (spec 7.2).
    merge_backup: bool,
}

impl TreeFile {
    /// Creates a new, empty tree. Fails if the file already exists.
    pub fn create(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        // Claim the name atomically; SQLite treats an empty file as an empty database.
        OpenOptions::new().write(true).create_new(true).open(path)?;

        Self::initialize(path).inspect_err(|_| {
            let _ = fs::remove_file(path);
        })
    }

    fn initialize(path: &Path) -> AppResult<Self> {
        let mut conn = connect(path)?;
        schema::migrate(&mut conn, schema::MIGRATIONS)?;

        let tx = conn.transaction()?;
        tx.pragma_update(None, "application_id", APPLICATION_ID)?;
        tx.execute(
            "INSERT INTO tree_meta (key, value) VALUES ('created_at', ?1), ('created_with', ?2)",
            (now_millis().to_string(), env!("CARGO_PKG_VERSION")),
        )?;
        tx.commit()?;

        Ok(Self::new(conn, path))
    }

    /// Opens an existing tree: checks that it is a Dzhins tree, that it is not damaged,
    /// and upgrades its schema if it was made by an older version of the app.
    pub fn open(path: &Path) -> AppResult<Self> {
        if !path.is_file() {
            return Err(AppError::new(
                ErrorCode::NotFound,
                format!("{} does not exist", path.display()),
            ));
        }
        let mut conn = connect(path)?;

        let application_id: i32 = conn.pragma_query_value(None, "application_id", |r| r.get(0))?;
        if application_id != APPLICATION_ID {
            return Err(AppError::new(
                ErrorCode::NotATree,
                format!("application_id is {application_id:#x}"),
            ));
        }

        check_integrity(&conn)?;
        let version = schema::schema_version(&conn)?;
        if version < schema::latest_version(schema::MIGRATIONS) {
            // A copy in the old format first (spec 4.3); never deleted automatically.
            crate::backup::before_upgrade(path, chrono::Local::now(), |target| {
                conn.execute("VACUUM INTO ?1", [target.to_string_lossy()])?;
                Ok(())
            })?;
        }
        schema::migrate(&mut conn, schema::MIGRATIONS)?;
        let auto_vacuum: i64 = conn.pragma_query_value(None, "auto_vacuum", |r| r.get(0))?;
        if auto_vacuum == 0 {
            // A tree made before step 1.6 (it has no media, so this is quick).
            conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
            conn.execute_batch("VACUUM")?;
        }
        media::collect_garbage(&conn)?;

        Ok(Self::new(conn, path))
    }

    fn new(conn: Connection, path: &Path) -> Self {
        Self {
            conn,
            path: path.to_path_buf(),
            history: History::default(),
            temp_folder: None,
            merge_backup: false,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The tree's name is its file name without the extension.
    pub fn name(&self) -> String {
        tree_name(&self.path)
    }

    pub fn schema_version(&self) -> AppResult<u32> {
        schema::schema_version(&self.conn)
    }

    /// Writes a consistent copy of the open tree to `dest` (which must not exist).
    pub fn copy_to(&self, dest: &Path) -> AppResult<()> {
        if dest.exists() {
            return Err(AppError::new(
                ErrorCode::AlreadyExists,
                format!("{} already exists", dest.display()),
            ));
        }
        self.conn
            .execute("VACUUM INTO ?1", [dest.to_string_lossy()])?;
        Ok(())
    }

    /// Changes the tree in one transaction that becomes one undo step (see `history.rs`).
    pub fn edit<T>(
        &mut self,
        label: ChangeLabel,
        f: impl FnOnce(&mut Edit<'_>) -> AppResult<T>,
    ) -> AppResult<T> {
        self.history.edit(&mut self.conn, label, f)
    }

    /// Undoes the last change. Returns false if there was nothing to undo.
    pub fn undo(&mut self) -> AppResult<bool> {
        self.history.undo(&mut self.conn)
    }

    /// Redoes the last undone change. Returns false if there was nothing to redo.
    pub fn redo(&mut self) -> AppResult<bool> {
        self.history.redo(&mut self.conn)
    }

    pub fn history_state(&self) -> HistoryState {
        self.history.state()
    }

    /// Whether anything changed since the tree was opened (then it gets a backup).
    pub fn has_changes(&self) -> bool {
        self.history.changes() > 0
    }

    /// Closes the file and releases the lock. Deleted media files are removed from the
    /// file now, and the temporary copies of media too.
    pub fn close(self) -> AppResult<()> {
        if let Err(error) = media::collect_garbage(&self.conn) {
            eprintln!("Could not remove unused media files: {error}");
        }
        if let Some(folder) = &self.temp_folder {
            // A copy that another program still has open stays; the next start removes it.
            let _ = fs::remove_dir_all(folder);
        }
        self.conn.close().map_err(|(_, error)| error.into())
    }
}

/// Opens the SQLite connection, sets it up and takes the exclusive lock.
fn connect(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    // Fail at once instead of waiting when another program holds the lock.
    conn.busy_timeout(Duration::ZERO)?;
    conn.pragma_update(None, "locking_mode", "EXCLUSIVE")?;
    conn.pragma_update(None, "foreign_keys", true)?;
    // Lets the file shrink when media are deleted (see `media::collect_garbage`). Takes
    // effect at once in a new, empty file, which the lock below would already fix, so
    // it is set here; an older tree gets it in `TreeFile::open`.
    conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
    // In exclusive locking mode the lock taken here is kept until the connection closes.
    conn.execute_batch("BEGIN EXCLUSIVE; COMMIT;")
        .map_err(|error| match AppError::from(error) {
            e if e.code == ErrorCode::InUse => {
                AppError::new(ErrorCode::InUse, format!("{} is locked", path.display()))
            }
            e => e,
        })?;
    Ok(conn)
}

/// Checks the structure of every table except `media_chunk`. The contents of media
/// files are most of the file: reading them all would make opening slow, and a damaged
/// photo must not keep the whole tree from opening. Damage there shows when that one
/// file is read.
fn check_integrity(conn: &Connection) -> AppResult<()> {
    let tables: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT name FROM sqlite_schema WHERE type = 'table' AND name <> 'media_chunk'
             ORDER BY name",
        )?;
        stmt.query_map([], |row| row.get(0))?
            .collect::<Result<_, _>>()?
    };
    let mut problems = Vec::new();
    for table in std::iter::once("sqlite_schema").chain(tables.iter().map(String::as_str)) {
        let mut stmt = conn.prepare(&format!("PRAGMA quick_check(\"{table}\")"))?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            let row = row?;
            if row != "ok" {
                problems.push(row);
            }
        }
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(AppError::new(ErrorCode::Corrupt, problems.join("; ")))
    }
}

/// The name shown for a tree file: the file name without the extension.
pub fn tree_name(path: &Path) -> String {
    path.file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Trims a text field and checks that it has at most `max` characters.
pub(crate) fn trimmed_text(text: &str, max: usize, what: &str) -> AppResult<String> {
    let trimmed = text.trim();
    if trimmed.chars().count() > max {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            format!("the {what} is longer than {max} characters"),
        ));
    }
    Ok(trimmed.to_string())
}

/// Milliseconds since the Unix epoch.
pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Seek, SeekFrom, Write};
    use tempfile::TempDir;

    fn tree_path(dir: &TempDir, name: &str) -> PathBuf {
        dir.path().join(format!("{name}.{TREE_EXTENSION}"))
    }

    #[test]
    fn creates_closes_and_reopens_a_tree() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "Желеви");

        let tree = TreeFile::create(&path).unwrap();
        assert_eq!(tree.name(), "Желеви");
        assert_eq!(
            tree.schema_version().unwrap(),
            schema::latest_version(schema::MIGRATIONS)
        );
        tree.close().unwrap();

        let tree = TreeFile::open(&path).unwrap();
        let created_with: String = tree
            .conn
            .query_row(
                "SELECT value FROM tree_meta WHERE key = 'created_with'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(created_with, env!("CARGO_PKG_VERSION"));
        tree.close().unwrap();
    }

    #[test]
    fn create_creates_missing_folders() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("a").join("b").join("tree.dzhins");
        TreeFile::create(&path).unwrap().close().unwrap();
        assert!(path.is_file());
    }

    #[test]
    fn create_refuses_an_existing_file_and_leaves_it_alone() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "taken");
        fs::write(&path, b"precious").unwrap();

        let error = TreeFile::create(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::AlreadyExists);
        assert_eq!(fs::read(&path).unwrap(), b"precious");
    }

    #[test]
    fn open_reports_a_missing_file() {
        let dir = TempDir::new().unwrap();
        let error = TreeFile::open(&tree_path(&dir, "nope")).err().unwrap();
        assert_eq!(error.code, ErrorCode::NotFound);
    }

    #[test]
    fn open_refuses_a_file_that_is_not_a_database() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "text");
        fs::write(&path, "just some text, definitely not SQLite ".repeat(200)).unwrap();
        let error = TreeFile::open(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::NotATree);
    }

    #[test]
    fn open_refuses_an_empty_file() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "empty");
        fs::write(&path, b"").unwrap();
        let error = TreeFile::open(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::NotATree);
    }

    #[test]
    fn open_refuses_another_programs_sqlite_database() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "other");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("CREATE TABLE t (x); INSERT INTO t VALUES (1);")
            .unwrap();
        conn.close().unwrap();

        let error = TreeFile::open(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::NotATree);
    }

    #[test]
    fn open_refuses_a_tree_from_a_newer_app() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "future");
        TreeFile::create(&path).unwrap().close().unwrap();
        let conn = Connection::open(&path).unwrap();
        conn.pragma_update(None, "user_version", 999).unwrap();
        conn.close().unwrap();

        let error = TreeFile::open(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::TooNew);
    }

    #[test]
    fn open_detects_a_damaged_file() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "damaged");
        let tree = TreeFile::create(&path).unwrap();
        // Enough rows to fill several pages, so there is something to damage.
        for i in 0..500 {
            tree.conn
                .execute(
                    "INSERT INTO tree_meta (key, value) VALUES (?1, ?2)",
                    (format!("key-{i}"), "x".repeat(100)),
                )
                .unwrap();
        }
        tree.close().unwrap();

        let page_size = 4096;
        let mut file = OpenOptions::new().write(true).open(&path).unwrap();
        file.seek(SeekFrom::Start(page_size * 2)).unwrap();
        file.write_all(&[0xA5; 4096]).unwrap();
        drop(file);

        let error = TreeFile::open(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::Corrupt, "{error}");
    }

    #[test]
    fn an_open_tree_cannot_be_opened_twice() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "busy");
        let first = TreeFile::create(&path).unwrap();

        let error = TreeFile::open(&path).err().unwrap();
        assert_eq!(error.code, ErrorCode::InUse);

        first.close().unwrap();
        TreeFile::open(&path).unwrap().close().unwrap();
    }

    #[test]
    fn copy_to_writes_a_valid_tree() {
        let dir = TempDir::new().unwrap();
        let path = tree_path(&dir, "original");
        let copy = tree_path(&dir, "copy");
        let tree = TreeFile::create(&path).unwrap();

        tree.copy_to(&copy).unwrap();
        let error = tree.copy_to(&copy).unwrap_err();
        assert_eq!(error.code, ErrorCode::AlreadyExists);
        tree.close().unwrap();

        let copied = TreeFile::open(&copy).unwrap();
        assert_eq!(copied.name(), "copy");
        copied.close().unwrap();
    }
}
