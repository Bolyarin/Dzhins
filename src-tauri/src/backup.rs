//! Automatic backups of trees (spec 4.3).
//!
//! A backup is a compact copy of the whole tree file (`VACUUM INTO`), made when a tree
//! that changed in this session is closed. Copies go to `<tree> - резервни копия` next
//! to the tree and, if chosen, to the same folder name inside a second folder. Only the
//! newest `keep` automatic copies are kept. Copies made before an upgrade of the file
//! format are never deleted automatically.
//!
//! The settings live in the app's data folder (`backup-settings.json`), not in a tree,
//! because backups are also made when the app exits.

use crate::error::{AppError, AppResult, ErrorCode};
use crate::names::validate_tree_name;
use crate::tree::{TREE_EXTENSION, TreeFile, tree_name};
use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const BACKUP_SETTINGS_FILE: &str = "backup-settings.json";
pub const DEFAULT_KEEP: u32 = 10;
pub const MAX_KEEP: u32 = 100;

/// Added to the tree's name for its backup folder: "Желеви - резервни копия".
pub const FOLDER_SUFFIX: &str = " - резервни копия";

/// Added to the file name of a copy made before an upgrade of the file format.
pub const UPGRADE_SUFFIX: &str = " преди обновяване";

/// Added to the file name of the copy made before the first merge of a session.
pub const MERGE_SUFFIX: &str = " преди сливане";

/// Added to the file name of the copy made before another tree is added.
pub const ADD_SUFFIX: &str = " преди добавяне";

const TIME_FORMAT: &str = "%Y-%m-%d %H-%M-%S";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSettings {
    /// How many automatic copies of each tree to keep (1–100).
    pub keep: u32,
    /// Another folder that gets the same copies (e.g. in OneDrive).
    #[serde(default)]
    pub second_folder: Option<String>,
}

impl Default for BackupSettings {
    fn default() -> Self {
        Self {
            keep: DEFAULT_KEEP,
            second_folder: None,
        }
    }
}

impl BackupSettings {
    pub fn validated(self) -> AppResult<Self> {
        if !(1..=MAX_KEEP).contains(&self.keep) {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                format!("keep is 1 to {MAX_KEEP}"),
            ));
        }
        let second_folder = match self.second_folder {
            Some(folder) if folder.trim().is_empty() => None,
            Some(folder) => {
                if !Path::new(folder.trim()).is_dir() {
                    return Err(AppError::new(
                        ErrorCode::NotFound,
                        format!("{folder} is not a folder"),
                    ));
                }
                Some(folder.trim().to_string())
            }
            None => None,
        };
        Ok(Self {
            keep: self.keep,
            second_folder,
        })
    }
}

/// The backup settings, kept in a JSON file (or only in memory, in tests).
pub struct BackupConfig {
    file: Option<PathBuf>,
    settings: BackupSettings,
}

impl BackupConfig {
    pub fn in_memory() -> Self {
        Self {
            file: None,
            settings: BackupSettings::default(),
        }
    }

    pub fn load(file: PathBuf) -> Self {
        let settings = fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str::<BackupSettings>(&text).ok())
            // A second folder that is gone (e.g. a removed drive) is kept: the backup
            // then warns instead of silently dropping the setting.
            .filter(|settings| (1..=MAX_KEEP).contains(&settings.keep))
            .unwrap_or_default();
        Self {
            file: Some(file),
            settings,
        }
    }

    pub fn settings(&self) -> &BackupSettings {
        &self.settings
    }

    pub fn set(&mut self, settings: BackupSettings) -> AppResult<()> {
        let settings = settings.validated()?;
        if let Some(file) = &self.file {
            if let Some(parent) = file.parent() {
                fs::create_dir_all(parent)?;
            }
            let text = serde_json::to_string_pretty(&settings)
                .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))?;
            fs::write(file, text)?;
        }
        self.settings = settings;
        Ok(())
    }

    /// The folders a tree's backups go to: next to the tree, then the second folder.
    pub fn folders(&self, tree: &Path) -> Vec<PathBuf> {
        let name = format!("{}{FOLDER_SUFFIX}", tree_name(tree));
        let mut folders = vec![tree.parent().unwrap_or(Path::new("")).join(&name)];
        if let Some(second) = &self.settings.second_folder {
            folders.push(Path::new(second).join(&name));
        }
        folders
    }
}

/// A backup file, as the list of a tree's backups shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub file_name: String,
    /// When the file was written, in milliseconds since the Unix epoch.
    pub modified: u64,
    pub size: u64,
    /// Made before an upgrade of the file format (kept until deleted by hand).
    pub before_upgrade: bool,
    /// Made before merging duplicates (kept until deleted by hand).
    pub before_merge: bool,
    /// Made before adding another tree (kept until deleted by hand).
    pub before_add: bool,
    /// In the second folder, not next to the tree.
    pub in_second_folder: bool,
}

/// Where a restored copy goes and what it is called, as the restore form suggests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSuggestion {
    pub folder: String,
    /// The tree's name, read from the backup's file name ("Желеви").
    pub tree_name: String,
}

/// "Желеви 2026-11-30 14-05-33" (+ suffix) + ".dzhins", in `folder`; " (2)" and so on if
/// that name is taken.
fn unique_backup_path(folder: &Path, tree: &str, time: DateTime<Local>, suffix: &str) -> PathBuf {
    let base = format!("{tree} {}{suffix}", time.format(TIME_FORMAT));
    let mut candidate = folder.join(format!("{base}.{TREE_EXTENSION}"));
    let mut number = 1;
    while candidate.exists() {
        number += 1;
        candidate = folder.join(format!("{base} ({number}).{TREE_EXTENSION}"));
    }
    candidate
}

/// Whether a file name is an automatic backup of this tree:
/// "<tree> YYYY-MM-DD HH-MM-SS[ (n)].dzhins".
pub fn is_automatic_backup(tree: &str, file_name: &str) -> bool {
    let Some(rest) = file_name
        .strip_prefix(tree)
        .and_then(|rest| rest.strip_prefix(' '))
        .and_then(|rest| rest.strip_suffix(&format!(".{TREE_EXTENSION}")))
    else {
        return false;
    };
    let (time, extra) = rest.split_at(rest.len().min(19));
    let time_ok = time.len() == 19
        && time.char_indices().all(|(index, c)| match index {
            4 | 7 | 13 | 16 => c == '-',
            10 => c == ' ',
            _ => c.is_ascii_digit(),
        });
    let extra_ok = extra.is_empty()
        || (extra.starts_with(" (")
            && extra.ends_with(')')
            && extra[2..extra.len() - 1]
                .chars()
                .all(|c| c.is_ascii_digit()));
    time_ok && extra_ok
}

/// Deletes the oldest automatic backups of a tree in a folder beyond `keep`.
fn rotate(folder: &Path, tree: &str, keep: u32) -> AppResult<()> {
    let mut backups: Vec<(u64, String, PathBuf)> = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type()?.is_file() && is_automatic_backup(tree, &file_name) {
            backups.push((modified_millis(&entry.path()), file_name, entry.path()));
        }
    }
    backups.sort();
    let extra = backups.len().saturating_sub(keep as usize);
    for (_, _, path) in backups.into_iter().take(extra) {
        fs::remove_file(path)?;
    }
    Ok(())
}

fn modified_millis(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| {
            u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
        })
}

/// Makes a backup folder. An error says which one: the plain "already exists" of a file
/// in the way would read as a tree with a taken name.
fn make_folder(folder: &Path) -> AppResult<()> {
    fs::create_dir_all(folder).map_err(|error| {
        AppError::new(
            ErrorCode::BackupFolder,
            format!("{} ({error})", folder.display()),
        )
    })
}

/// Makes the automatic backup of an open tree in every backup folder and deletes the
/// copies beyond `keep`. Returns the copy next to the tree. Every folder is tried even
/// if one fails; the first error is returned.
pub fn back_up(
    tree: &TreeFile,
    config: &BackupConfig,
    time: DateTime<Local>,
) -> AppResult<PathBuf> {
    let name = tree.name();
    let mut first: Option<PathBuf> = None;
    let mut error: Option<AppError> = None;
    for folder in config.folders(tree.path()) {
        let result = (|| -> AppResult<PathBuf> {
            make_folder(&folder)?;
            let path = match &first {
                // The second folder gets a plain copy of the first one.
                Some(made) => {
                    let target = unique_backup_path(&folder, &name, time, "");
                    fs::copy(made, &target)?;
                    target
                }
                None => {
                    let target = unique_backup_path(&folder, &name, time, "");
                    tree.copy_to(&target)?;
                    target
                }
            };
            rotate(&folder, &name, config.settings().keep)?;
            Ok(path)
        })();
        match result {
            Ok(path) => {
                if first.is_none() {
                    first = Some(path);
                }
            }
            // This one already names the folder.
            Err(failure) if failure.code == ErrorCode::BackupFolder => {
                error.get_or_insert(failure);
            }
            Err(failure) => {
                error.get_or_insert(AppError::new(
                    failure.code,
                    format!("backup to {}: {}", folder.display(), failure.message),
                ));
            }
        }
    }
    match (first, error) {
        (_, Some(error)) => Err(error),
        (Some(path), None) => Ok(path),
        (None, None) => Err(AppError::new(ErrorCode::Io, "no backup folder")),
    }
}

/// The copy made before the file format of a tree is upgraded: next to the tree, never
/// deleted automatically. `copy` writes the file (the tree is open and locked).
pub fn before_upgrade(
    tree: &Path,
    time: DateTime<Local>,
    copy: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<PathBuf> {
    kept_copy(tree, time, UPGRADE_SUFFIX, copy)
}

/// The copy made before the first merge of duplicates in a session (spec 7.2): like
/// the one before an upgrade.
pub fn before_merge(
    tree: &Path,
    time: DateTime<Local>,
    copy: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<PathBuf> {
    kept_copy(tree, time, MERGE_SUFFIX, copy)
}

/// The copy made every time before another tree is added into this one (spec 8.3).
pub fn before_add(
    tree: &Path,
    time: DateTime<Local>,
    copy: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<PathBuf> {
    kept_copy(tree, time, ADD_SUFFIX, copy)
}

fn kept_copy(
    tree: &Path,
    time: DateTime<Local>,
    suffix: &str,
    copy: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<PathBuf> {
    let folder = BackupConfig::in_memory().folders(tree).remove(0);
    make_folder(&folder)?;
    let target = unique_backup_path(&folder, &tree_name(tree), time, suffix);
    copy(&target)?;
    Ok(target)
}

/// Every backup of a tree in its backup folders, newest first.
pub fn list(tree: &Path, config: &BackupConfig) -> AppResult<Vec<BackupInfo>> {
    let name = tree_name(tree);
    let mut backups = Vec::new();
    for (index, folder) in config.folders(tree).into_iter().enumerate() {
        let Ok(entries) = fs::read_dir(&folder) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let is_tree = path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case(TREE_EXTENSION));
            if !is_tree || !path.is_file() {
                continue;
            }
            let stem = file_name.trim_end_matches(&format!(".{TREE_EXTENSION}"));
            backups.push(BackupInfo {
                path: path.to_string_lossy().into_owned(),
                before_upgrade: stem.starts_with(&name) && stem.contains(UPGRADE_SUFFIX),
                before_merge: stem.starts_with(&name) && stem.contains(MERGE_SUFFIX),
                before_add: stem.starts_with(&name) && stem.contains(ADD_SUFFIX),
                modified: modified_millis(&path),
                size: entry.metadata().map_or(0, |metadata| metadata.len()),
                file_name,
                in_second_folder: index > 0,
            });
        }
    }
    backups.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| b.file_name.cmp(&a.file_name))
    });
    Ok(backups)
}

/// Where a restored copy of `backup` goes: the folder of the tree (the parent of the
/// backup folder), and the tree's name read from the file name.
pub fn suggest_restore(backup: &Path) -> RestoreSuggestion {
    let folder = backup.parent().unwrap_or(Path::new(""));
    let folder_name = folder
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let (tree_folder, from_folder) = match folder_name.strip_suffix(FOLDER_SUFFIX) {
        Some(tree) => (folder.parent().unwrap_or(folder), Some(tree.to_string())),
        None => (folder, None),
    };
    let stem = tree_name(backup);
    let tree = from_folder.unwrap_or_else(|| {
        // "Желеви 2026-11-30 14-05-33 …": everything before the date.
        let words: Vec<&str> = stem.split(' ').collect();
        let date = words
            .iter()
            .position(|word| word.len() == 10 && word.chars().filter(|c| *c == '-').count() == 2);
        match date {
            Some(index) if index > 0 => words[..index].join(" "),
            _ => stem.clone(),
        }
    });
    RestoreSuggestion {
        folder: tree_folder.to_string_lossy().into_owned(),
        tree_name: validate_tree_name(&tree).unwrap_or(stem),
    }
}

/// Renames a tree's backup folders and the automatic backups in them, after the tree
/// was renamed. Problems are logged: the rename of the tree itself already happened.
pub fn rename(config: &BackupConfig, old_tree: &Path, new_tree: &Path) {
    let old_name = tree_name(old_tree);
    let new_name = tree_name(new_tree);
    for (old_folder, new_folder) in config
        .folders(old_tree)
        .into_iter()
        .zip(config.folders(new_tree))
    {
        if !old_folder.is_dir() || new_folder.exists() {
            continue;
        }
        if let Err(error) = fs::rename(&old_folder, &new_folder) {
            eprintln!("Could not rename {}: {error}", old_folder.display());
            continue;
        }
        let Ok(entries) = fs::read_dir(&new_folder) else {
            continue;
        };
        for entry in entries.flatten() {
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let renamed = if is_automatic_backup(&old_name, &file_name)
                || file_name.starts_with(&format!("{old_name} "))
                    && [UPGRADE_SUFFIX, MERGE_SUFFIX, ADD_SUFFIX]
                        .iter()
                        .any(|suffix| file_name.contains(suffix))
            {
                format!("{new_name}{}", &file_name[old_name.len()..])
            } else {
                continue;
            };
            let target = new_folder.join(renamed);
            if !target.exists()
                && let Err(error) = fs::rename(entry.path(), &target)
            {
                eprintln!("Could not rename {}: {error}", entry.path().display());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use tempfile::TempDir;

    fn at(second: u32) -> DateTime<Local> {
        Local
            .with_ymd_and_hms(2026, 11, 30, 14, 5, second)
            .single()
            .unwrap()
    }

    #[test]
    fn automatic_backup_names() {
        assert!(is_automatic_backup(
            "Желеви",
            "Желеви 2026-11-30 14-05-33.dzhins"
        ));
        assert!(is_automatic_backup(
            "Желеви",
            "Желеви 2026-11-30 14-05-33 (2).dzhins"
        ));
        assert!(!is_automatic_backup(
            "Желеви",
            "Желеви 2026-11-30 14-05-33 преди обновяване.dzhins"
        ));
        assert!(!is_automatic_backup("Желеви", "Желеви.dzhins"));
        assert!(!is_automatic_backup(
            "Желеви",
            "Желеви 2 2026-11-30 14-05-33.dzhins"
        ));
        assert!(!is_automatic_backup(
            "Желеви",
            "Желеви 2026-11-30 14-05-33.txt"
        ));
        assert!(!is_automatic_backup(
            "Желеви",
            "Желеви 2026-11-30 14:05:33.dzhins"
        ));
    }

    #[test]
    fn unique_names_get_a_number() {
        let dir = TempDir::new().unwrap();
        let first = unique_backup_path(dir.path(), "Желеви", at(1), "");
        fs::write(&first, b"x").unwrap();
        let second = unique_backup_path(dir.path(), "Желеви", at(1), "");
        assert_eq!(
            first.file_name().unwrap(),
            "Желеви 2026-11-30 14-05-01.dzhins"
        );
        assert_eq!(
            second.file_name().unwrap(),
            "Желеви 2026-11-30 14-05-01 (2).dzhins"
        );
    }

    #[test]
    fn rotation_keeps_the_newest_automatic_copies_only() {
        let dir = TempDir::new().unwrap();
        for second in 0..5 {
            let path = dir
                .path()
                .join(format!("Желеви 2026-11-30 14-05-0{second}.dzhins"));
            fs::write(&path, b"x").unwrap();
            // Distinct modification times on every file system.
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        let manual = dir
            .path()
            .join("Желеви 2026-11-30 14-00-00 преди обновяване.dzhins");
        fs::write(&manual, b"x").unwrap();
        let merge = dir
            .path()
            .join("Желеви 2026-11-30 14-01-00 преди сливане.dzhins");
        fs::write(&merge, b"x").unwrap();
        let other = dir.path().join("Петрови 2026-11-30 14-00-00.dzhins");
        fs::write(&other, b"x").unwrap();

        rotate(dir.path(), "Желеви", 2).unwrap();
        let mut left: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(
            left,
            vec![
                "Желеви 2026-11-30 14-00-00 преди обновяване.dzhins",
                "Желеви 2026-11-30 14-01-00 преди сливане.dzhins",
                "Желеви 2026-11-30 14-05-03.dzhins",
                "Желеви 2026-11-30 14-05-04.dzhins",
                "Петрови 2026-11-30 14-00-00.dzhins",
            ]
        );
    }

    #[test]
    fn restore_suggestions() {
        // Paths are joined, not written as "C:\…": CI runs on Linux, where "\" is not
        // a separator and the whole text would be one file name.
        let root = TempDir::new().unwrap();
        let trees = root.path().join("Дървета");
        let suggestion = suggest_restore(
            &trees
                .join("Желеви - резервни копия")
                .join("Желеви 2026-11-30 14-05-33.dzhins"),
        );
        assert_eq!(suggestion.tree_name, "Желеви");
        assert_eq!(Path::new(&suggestion.folder), trees);

        let one_drive = root.path().join("OneDrive");
        let loose = suggest_restore(&one_drive.join("Петрови 2026-11-30 14-05-33 (2).dzhins"));
        assert_eq!(loose.tree_name, "Петрови");
        assert_eq!(Path::new(&loose.folder), one_drive);

        let odd = suggest_restore(&root.path().join("копие.dzhins"));
        assert_eq!(odd.tree_name, "копие");
    }

    #[test]
    fn settings_are_checked_and_saved() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("app").join(BACKUP_SETTINGS_FILE);
        let mut config = BackupConfig::load(file.clone());
        assert_eq!(config.settings(), &BackupSettings::default());

        let error = config
            .set(BackupSettings {
                keep: 0,
                second_folder: None,
            })
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
        let error = config
            .set(BackupSettings {
                keep: 5,
                second_folder: Some(dir.path().join("nope").to_string_lossy().into_owned()),
            })
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::NotFound);

        let second = dir.path().to_string_lossy().into_owned();
        config
            .set(BackupSettings {
                keep: 5,
                second_folder: Some(format!(" {second} ")),
            })
            .unwrap();
        let loaded = BackupConfig::load(file);
        assert_eq!(loaded.settings().keep, 5);
        assert_eq!(
            loaded.settings().second_folder.as_deref(),
            Some(second.as_str())
        );
    }

    #[test]
    fn a_damaged_settings_file_gives_the_defaults() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join(BACKUP_SETTINGS_FILE);
        fs::write(&file, r#"{"keep": 1000}"#).unwrap();
        assert_eq!(
            BackupConfig::load(file.clone()).settings(),
            &BackupSettings::default()
        );
        fs::write(&file, "not json").unwrap();
        assert_eq!(
            BackupConfig::load(file).settings(),
            &BackupSettings::default()
        );
    }
}
