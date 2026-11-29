//! Tree names. A tree's name is its file name, so it must be a valid Windows file name.

use crate::error::{AppError, AppResult, ErrorCode};
use crate::tree::TREE_EXTENSION;
use std::path::{Path, PathBuf};

pub const MAX_NAME_CHARS: usize = 100;

const FORBIDDEN_CHARS: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

const RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Checks a tree name typed by the user and returns it trimmed.
pub fn validate_tree_name(raw: &str) -> AppResult<String> {
    let name = raw.trim();
    let invalid = |why: &str| Err(AppError::new(ErrorCode::InvalidName, why.to_owned()));

    if name.is_empty() {
        return invalid("the name is empty");
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return invalid("the name is too long");
    }
    if name
        .chars()
        .any(|c| FORBIDDEN_CHARS.contains(&c) || c.is_control())
    {
        return invalid("the name contains a character that file names cannot have");
    }
    if name.ends_with('.') {
        return invalid("the name ends with a dot");
    }
    // Windows reserves these names, also with an extension ("con.dzhins").
    let base = name.split('.').next().unwrap_or(name).trim_end();
    if RESERVED_NAMES
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(base))
    {
        return invalid("the name is reserved by Windows");
    }
    Ok(name.to_owned())
}

/// `<folder>\<name>.dzhins`
pub fn tree_file_path(folder: &Path, name: &str) -> PathBuf {
    folder.join(format!("{name}.{TREE_EXTENSION}"))
}

/// Whether two paths point to the same file name (case-insensitive on Windows).
pub fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(raw: &str) -> Option<ErrorCode> {
        validate_tree_name(raw).err().map(|e| e.code)
    }

    #[test]
    fn accepts_ordinary_names_and_trims_them() {
        assert_eq!(validate_tree_name("  Желеви  ").unwrap(), "Желеви");
        assert_eq!(
            validate_tree_name("Семейство Желеви (1880-2026)").unwrap(),
            "Семейство Желеви (1880-2026)"
        );
        assert_eq!(validate_tree_name("v1.2 draft").unwrap(), "v1.2 draft");
        assert_eq!(validate_tree_name("Console").unwrap(), "Console");
    }

    #[test]
    fn rejects_empty_names() {
        assert_eq!(code(""), Some(ErrorCode::InvalidName));
        assert_eq!(code("   "), Some(ErrorCode::InvalidName));
    }

    #[test]
    fn rejects_characters_that_file_names_cannot_have() {
        for name in [
            "a/b", "a\\b", "a:b", "a*b", "a?b", "a\"b", "a<b", "a>b", "a|b", "a\tb",
        ] {
            assert_eq!(code(name), Some(ErrorCode::InvalidName), "{name}");
        }
    }

    #[test]
    fn rejects_trailing_dots_and_reserved_names() {
        assert_eq!(code("tree."), Some(ErrorCode::InvalidName));
        for name in ["CON", "con", "Nul", "com1", "LPT9", "aux.backup"] {
            assert_eq!(code(name), Some(ErrorCode::InvalidName), "{name}");
        }
    }

    #[test]
    fn limits_the_length_in_characters_not_bytes() {
        let cyrillic = "Ж".repeat(MAX_NAME_CHARS);
        assert!(validate_tree_name(&cyrillic).is_ok());
        assert_eq!(code(&format!("{cyrillic}Ж")), Some(ErrorCode::InvalidName));
    }

    #[test]
    fn builds_the_file_path() {
        let path = tree_file_path(Path::new("trees"), "Желеви");
        assert_eq!(path, Path::new("trees").join("Желеви.dzhins"));
    }
}
