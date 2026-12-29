//! Errors returned to the UI.
//!
//! Every error has a stable `code` that the UI translates (see `errors.*` in the locales)
//! and an English `message` with details for logs and bug reports.

use serde::Serialize;
use std::fmt;
use std::io;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    /// The file does not exist (any more).
    NotFound,
    /// A file with the target name already exists.
    AlreadyExists,
    /// The tree name cannot be used as a file name.
    InvalidName,
    /// The file is not a Dzhins tree.
    NotATree,
    /// The file was made by a newer version of Dzhins.
    TooNew,
    /// The file is damaged (integrity check failed).
    Corrupt,
    /// The file is locked by another window or program.
    InUse,
    /// The operation is not allowed on the tree that is open right now.
    TreeIsOpen,
    /// The operation needs an open tree, and none is open.
    NoTreeOpen,
    /// A person (or another record) does not exist, e.g. it was just deleted.
    RecordNotFound,
    /// A record cannot be deleted because others use it (e.g. a place used by events).
    RecordInUse,
    /// The change would make a person their own parent or ancestor.
    RelationshipLoop,
    /// The two people are already related that way (e.g. already parent and child).
    AlreadyRelated,
    /// The UI sent data that cannot be saved (e.g. a name part that is too long).
    InvalidInput,
    /// The file to import is not GEDCOM (nor a GEDZIP or ZIP with a `.ged` in it).
    NotGedcom,
    /// A media file of this type is not opened, so that no program from a tree runs.
    BlockedType,
    /// The folder for the backups cannot be made (e.g. a file has its name).
    BackupFolder,
    /// Any other file system error.
    Io,
    /// Any other database error.
    Database,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppError {
    pub code: ErrorCode,
    pub message: String,
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<io::Error> for AppError {
    fn from(error: io::Error) -> Self {
        let code = match error.kind() {
            io::ErrorKind::NotFound => ErrorCode::NotFound,
            io::ErrorKind::AlreadyExists => ErrorCode::AlreadyExists,
            _ => ErrorCode::Io,
        };
        Self::new(code, error.to_string())
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(error: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode as Sqlite;
        let code = match error.sqlite_error_code() {
            Some(Sqlite::DatabaseBusy | Sqlite::DatabaseLocked) => ErrorCode::InUse,
            Some(Sqlite::NotADatabase) => ErrorCode::NotATree,
            Some(Sqlite::DatabaseCorrupt) => ErrorCode::Corrupt,
            _ => ErrorCode::Database,
        };
        Self::new(code, error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_with_camel_case_code() {
        let error = AppError::new(ErrorCode::NotATree, "nope");
        let json = serde_json::to_string(&error).unwrap();
        assert_eq!(json, r#"{"code":"notATree","message":"nope"}"#);
    }

    #[test]
    fn maps_io_error_kinds() {
        let missing = io::Error::new(io::ErrorKind::NotFound, "gone");
        assert_eq!(AppError::from(missing).code, ErrorCode::NotFound);
        let exists = io::Error::new(io::ErrorKind::AlreadyExists, "taken");
        assert_eq!(AppError::from(exists).code, ErrorCode::AlreadyExists);
        let other = io::Error::other("boom");
        assert_eq!(AppError::from(other).code, ErrorCode::Io);
    }
}
