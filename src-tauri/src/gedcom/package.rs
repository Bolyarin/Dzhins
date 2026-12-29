//! The file being imported (spec 8.1): a `.ged`, a GEDZIP (`.gdz`) or a ZIP with a `.ged`
//! and pictures, and the media files it names.
//!
//! In an archive the files are taken from it directly. Next to a `.ged` they are looked
//! for by their path, relative to the `.ged`, and by name in the folders around it.
//! Addresses on the internet are never downloaded (spec 2: no network requests).

use crate::error::{AppError, AppResult, ErrorCode};
use crate::tree::now_millis;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use zip::ZipArchive;

/// The `.ged` inside a GEDZIP (GEDCOM 7.0).
const GEDZIP_ENTRY: &str = "gedcom.ged";

/// Biggest `.ged` the app reads.
const MAX_GED_BYTES: u64 = 512 << 20;

/// How deep and how many files the search around a `.ged` looks at.
const SEARCH_DEPTH: usize = 4;
const SEARCH_FILES: usize = 50_000;

pub enum Package {
    Ged {
        folder: PathBuf,
        /// File name (lower case) → paths, built on first use.
        by_name: Option<HashMap<String, Vec<PathBuf>>>,
    },
    Zip {
        archive: Box<ZipArchive<File>>,
        /// The folder of the `.ged` inside the archive ("" at the root, else "a/b/").
        base: String,
        /// Entry path (lower case, "/") → index.
        by_path: HashMap<String, usize>,
        /// File name (lower case) → indices.
        by_name: HashMap<String, Vec<usize>>,
        temp: TempFolder,
    },
}

/// Where a media file was found.
#[derive(Debug, PartialEq, Eq)]
pub enum Found {
    File(PathBuf),
    /// An address on the internet: not downloaded.
    Online,
    Missing,
}

impl Package {
    /// Opens the file and reads the bytes of its `.ged`.
    pub fn open(path: &Path) -> AppResult<(Self, Vec<u8>)> {
        let mut file = File::open(path).map_err(|error| match error.kind() {
            io::ErrorKind::NotFound => AppError::new(
                ErrorCode::NotFound,
                format!("{} does not exist", path.display()),
            ),
            _ => error.into(),
        })?;
        let mut magic = [0_u8; 4];
        let is_zip = file.read(&mut magic).is_ok_and(|read| read == 4) && magic == *b"PK\x03\x04";
        if !is_zip {
            if fs::metadata(path)?.len() > MAX_GED_BYTES {
                return Err(not_gedcom("the file is too big"));
            }
            let bytes = fs::read(path)?;
            check_gedcom(&bytes)?;
            let folder = path.parent().unwrap_or(Path::new("")).to_path_buf();
            return Ok((
                Self::Ged {
                    folder,
                    by_name: None,
                },
                bytes,
            ));
        }

        let mut archive = ZipArchive::new(File::open(path)?)
            .map_err(|error| not_gedcom(&format!("not a readable ZIP: {error}")))?;
        let mut by_path = HashMap::new();
        let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
        let mut geds: Vec<(usize, String)> = Vec::new();
        for index in 0..archive.len() {
            let Some(Ok(name)) = archive.name_for_index(index) else {
                continue;
            };
            let name = name.replace('\\', "/");
            if name.ends_with('/') {
                continue;
            }
            let lower = name.to_lowercase();
            if lower.ends_with(".ged") && !lower.contains("__macosx/") {
                geds.push((index, name.clone()));
            }
            let file_name = lower.rsplit('/').next().unwrap_or(&lower).to_string();
            by_name.entry(file_name).or_default().push(index);
            by_path.insert(lower, index);
        }
        // GEDZIP: gedcom.ged at the root; a ZIP: the .ged nearest the root.
        geds.sort_by_key(|(_, name)| {
            (
                name.to_lowercase() != GEDZIP_ENTRY,
                name.matches('/').count(),
            )
        });
        let Some((ged_index, ged_name)) = geds.into_iter().next() else {
            return Err(not_gedcom("there is no .ged file in the archive"));
        };
        let mut entry = archive
            .by_index(ged_index)
            .map_err(|error| not_gedcom(&error.to_string()))?;
        if entry.size() > MAX_GED_BYTES {
            return Err(not_gedcom("the .ged is too big"));
        }
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes)?;
        drop(entry);
        check_gedcom(&bytes)?;
        let base = match ged_name.rfind('/') {
            Some(slash) => ged_name[..=slash].to_lowercase(),
            None => String::new(),
        };
        Ok((
            Self::Zip {
                archive: Box::new(archive),
                base,
                by_path,
                by_name,
                temp: TempFolder::new("import"),
            },
            bytes,
        ))
    }

    /// Finds a media file named in the GEDCOM file (a path or a URI).
    pub fn find(&mut self, file: &str) -> AppResult<Found> {
        let file = file.trim();
        let lower = file.to_lowercase();
        if lower.starts_with("http://")
            || lower.starts_with("https://")
            || lower.starts_with("ftp://")
        {
            return Ok(Found::Online);
        }
        let path = match lower.strip_prefix("file://") {
            Some(_) => {
                let rest = &file["file://".len()..];
                // file:///C:/a.jpg → C:/a.jpg
                let rest = rest
                    .strip_prefix('/')
                    .filter(|r| r.get(1..2) == Some(":"))
                    .unwrap_or(rest);
                super::read::percent_decode(rest)
            }
            None => file.to_string(),
        };
        match self {
            Self::Ged { folder, by_name } => Ok(find_near(folder, by_name, &path)),
            Self::Zip {
                archive,
                base,
                by_path,
                by_name,
                temp,
            } => {
                let mut candidates = vec![path.clone()];
                let decoded = super::read::percent_decode(&path);
                if decoded != path {
                    candidates.push(decoded);
                }
                let mut index = None;
                for candidate in &candidates {
                    let normal = candidate
                        .replace('\\', "/")
                        .trim_start_matches("./")
                        .trim_start_matches('/')
                        .to_lowercase();
                    index = by_path
                        .get(&format!("{base}{normal}"))
                        .or_else(|| by_path.get(&normal))
                        .copied();
                    if index.is_some() {
                        break;
                    }
                }
                if index.is_none() {
                    let name = super::read::file_name_of(&path).to_lowercase();
                    index = by_name
                        .get(&name)
                        .filter(|found| found.len() == 1)
                        .map(|found| found[0]);
                }
                let Some(index) = index else {
                    return Ok(Found::Missing);
                };
                let mut entry = archive
                    .by_index(index)
                    .map_err(|error| AppError::new(ErrorCode::Io, error.to_string()))?;
                let name = super::read::file_name_of(&path);
                let target = temp.file(index, &name)?;
                let mut out = File::create(&target)?;
                io::copy(&mut entry, &mut out)?;
                Ok(Found::File(target))
            }
        }
    }
}

/// A file next to a `.ged`: the path as it is, relative to the `.ged`, or a file with
/// the same name in the folders around it.
fn find_near(
    folder: &Path,
    by_name: &mut Option<HashMap<String, Vec<PathBuf>>>,
    path: &str,
) -> Found {
    let mut candidates = vec![path.to_string()];
    let decoded = super::read::percent_decode(path);
    if decoded != path {
        candidates.push(decoded);
    }
    for candidate in &candidates {
        let as_given = PathBuf::from(candidate.replace('\\', std::path::MAIN_SEPARATOR_STR));
        if as_given.is_absolute() && as_given.is_file() {
            return Found::File(as_given);
        }
        let relative = folder.join(candidate.replace('\\', "/").trim_start_matches('/'));
        if relative.is_file() {
            return Found::File(relative);
        }
    }
    let name = super::read::file_name_of(path).to_lowercase();
    if name.is_empty() {
        return Found::Missing;
    }
    let index = by_name.get_or_insert_with(|| index_folder(folder));
    match index.get(&name).and_then(|found| found.first()) {
        Some(found) => Found::File(found.clone()),
        None => Found::Missing,
    }
}

fn index_folder(folder: &Path) -> HashMap<String, Vec<PathBuf>> {
    let mut index: HashMap<String, Vec<PathBuf>> = HashMap::new();
    let mut queue = vec![(folder.to_path_buf(), 0_usize)];
    let mut seen = 0;
    while let Some((dir, depth)) = queue.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if depth < SEARCH_DEPTH {
                    queue.push((path, depth + 1));
                }
            } else if kind.is_file() {
                seen += 1;
                if seen > SEARCH_FILES {
                    return index;
                }
                let name = entry.file_name().to_string_lossy().to_lowercase();
                index.entry(name).or_default().push(path);
            }
        }
    }
    index
}

/// Does it look like GEDCOM: a `0 HEAD` line at the start (after a BOM)?
fn check_gedcom(bytes: &[u8]) -> AppResult<()> {
    let start = &bytes[..bytes.len().min(256)];
    let utf16 = start.len() > 1
        && (start[0] == 0
            || start[1] == 0
            || start.starts_with(&[0xFF, 0xFE])
            || start.starts_with(&[0xFE, 0xFF]));
    let text: String = if utf16 {
        start
            .iter()
            .filter(|&&b| b != 0 && b < 0x80)
            .map(|&b| char::from(b))
            .collect()
    } else {
        String::from_utf8_lossy(start).into_owned()
    };
    let text = text.trim_start_matches(['\u{FEFF}', '\u{FFFD}', ' ', '\r', '\n', '\t']);
    if text.starts_with("0 HEAD") {
        Ok(())
    } else {
        Err(not_gedcom("the file does not start with 0 HEAD"))
    }
}

fn not_gedcom(message: &str) -> AppError {
    AppError::new(ErrorCode::NotGedcom, message.to_string())
}

/// A folder for temporary files (taken out of an archive, or a tree to add); deleted
/// when dropped. It is made when the first file goes in.
pub struct TempFolder {
    path: PathBuf,
}

impl TempFolder {
    pub(crate) fn new(prefix: &str) -> Self {
        // Two folders made in the same millisecond must differ too.
        static NUMBER: AtomicU32 = AtomicU32::new(0);
        Self {
            path: std::env::temp_dir().join("Dzhins").join(format!(
                "{prefix}-{}-{}-{}",
                std::process::id(),
                now_millis(),
                NUMBER.fetch_add(1, Ordering::Relaxed)
            )),
        }
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    fn file(&self, index: usize, name: &str) -> AppResult<PathBuf> {
        let folder = self.path.join(index.to_string());
        fs::create_dir_all(&folder)?;
        let name: String = name
            .chars()
            .map(|c| {
                if "<>:\"/\\|?*".contains(c) || c.is_control() {
                    '_'
                } else {
                    c
                }
            })
            .collect();
        Ok(folder.join(if name.trim().is_empty() {
            "file".into()
        } else {
            name
        }))
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::TempDir;
    use zip::write::SimpleFileOptions;

    const GED: &str = "0 HEAD\n1 GEDC\n2 VERS 7.0\n0 TRLR\n";

    fn zip_with(path: &Path, files: &[(&str, &[u8])]) {
        let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, data) in files {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn opens_a_ged_and_finds_files_around_it() {
        let dir = TempDir::new().unwrap();
        let ged = dir.path().join("дърво.ged");
        fs::write(&ged, format!("\u{FEFF}{GED}")).unwrap();
        fs::create_dir_all(dir.path().join("снимки").join("стари")).unwrap();
        let photo = dir.path().join("снимки").join("стари").join("Баба.jpg");
        fs::write(&photo, b"jpg").unwrap();

        let (mut package, bytes) = Package::open(&ged).unwrap();
        assert!(bytes.ends_with(b"0 TRLR\n"));
        assert_eq!(
            package.find("снимки/стари/Баба.jpg").unwrap(),
            Found::File(dir.path().join("снимки/стари/Баба.jpg"))
        );
        // By name, anywhere around the .ged, whatever the old absolute path was.
        assert_eq!(
            package.find(r"C:\Users\x\Pictures\баба.JPG").unwrap(),
            Found::File(photo.clone())
        );
        assert_eq!(
            package.find(&photo.to_string_lossy()).unwrap(),
            Found::File(photo.clone())
        );
        assert_eq!(
            package.find("https://example.com/a.jpg").unwrap(),
            Found::Online
        );
        assert_eq!(package.find("липсва.jpg").unwrap(), Found::Missing);
    }

    #[test]
    fn opens_a_gedzip_and_takes_files_from_it() {
        let dir = TempDir::new().unwrap();
        let gdz = dir.path().join("дърво.gdz");
        zip_with(
            &gdz,
            &[
                ("media/Сватба 1912.jpg", b"jpg-bytes"),
                ("gedcom.ged", GED.as_bytes()),
                ("other/old.ged", GED.as_bytes()),
            ],
        );
        let (mut package, bytes) = Package::open(&gdz).unwrap();
        assert_eq!(bytes, GED.as_bytes());
        let Found::File(found) = package
            .find("media/%D0%A1%D0%B2%D0%B0%D1%82%D0%B1%D0%B0%201912.jpg")
            .unwrap()
        else {
            panic!("not found");
        };
        assert_eq!(fs::read(&found).unwrap(), b"jpg-bytes");
        assert_eq!(found.file_name().unwrap(), "Сватба 1912.jpg");
        assert_eq!(package.find("other.jpg").unwrap(), Found::Missing);
        drop(package);
        assert!(!found.exists(), "the copies are deleted with the package");
    }

    #[test]
    fn a_zip_with_the_ged_in_a_folder() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("export.zip");
        zip_with(
            &path,
            &[
                ("Семейство/семейство.ged", GED.as_bytes()),
                ("Семейство/media/a.png", b"png"),
            ],
        );
        let (mut package, _) = Package::open(&path).unwrap();
        assert!(matches!(
            package.find("media\\a.png").unwrap(),
            Found::File(_)
        ));
    }

    #[test]
    fn refuses_files_that_are_not_gedcom() {
        let dir = TempDir::new().unwrap();
        let text = dir.path().join("a.ged");
        fs::write(&text, "hello").unwrap();
        assert_eq!(
            Package::open(&text).err().unwrap().code,
            ErrorCode::NotGedcom
        );
        let zip = dir.path().join("a.zip");
        zip_with(&zip, &[("a.txt", b"x")]);
        assert_eq!(
            Package::open(&zip).err().unwrap().code,
            ErrorCode::NotGedcom
        );
        let missing = dir.path().join("missing.ged");
        assert_eq!(
            Package::open(&missing).err().unwrap().code,
            ErrorCode::NotFound
        );
    }
}
