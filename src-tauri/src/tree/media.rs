//! Media: photos, documents, audio and video (spec 5.8, 6.8, 6.9).
//!
//! **Storage.** The contents of a file live in `media_file` and `media_chunk` (parts of
//! 1 MiB), once per distinct content (SHA-256). These tables are outside the undo
//! history: their rows never change, so the history only has to keep the small `media`
//! and `media_link` rows. A file that no media item uses any more is deleted when the
//! tree is opened or closed ([`collect_garbage`]), when the history is empty anyway.
//! So deleting a media item can be undone for the whole session.
//!
//! **Adding files** takes two steps: [`inspect_file`] (outside the tree lock) and
//! [`TreeFile::store_file`] copy a file into the tree without touching the history, then
//! [`TreeFile::create_media`] adds the media items for all stored files in one undo step.
//! The UI stores the files one by one and shows the progress.
//!
//! **Pictures** the app can read (JPEG, PNG, GIF, WebP, BMP, TIFF) get a small
//! thumbnail when they are added, turned the right way up (EXIF). The UI loads
//! thumbnails, pictures and profile photos through the `media:` protocol
//! (`src/media_protocol.rs`), by the file's SHA-256, so the URLs never go stale.

use super::dates::{DateValue, date_from_column, date_values};
use super::events::{EventKind, EventOwner, MAX_DESCRIPTION_CHARS, PlaceRef, owner_events};
use super::families::family_subject;
use super::history::{Action, ChangeLabel, Edit};
use super::people::{NameFields, main_name, now, person_exists, person_missing};
use super::places::{place_exists, place_titles, resolve_place};
use super::sources::{MAX_DETAIL_CHARS, cleaned_note};
use super::{TreeFile, now_millis, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage, imageops::FilterType};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Cursor, Read, Write};
use std::path::{Path, PathBuf};

/// Size of one part of a stored file.
pub const CHUNK_BYTES: usize = 1 << 20;

/// Longest side of a thumbnail, in pixels.
pub const THUMBNAIL_PIXELS: u32 = 400;

/// Side of a (square) profile photo, in pixels.
pub const AVATAR_PIXELS: u32 = 256;

/// Longest side of a picture converted for viewing in the app (e.g. from TIFF).
pub const PREVIEW_PIXELS: u32 = 2560;

/// Pictures larger than this are stored without a thumbnail (decoding them would need
/// too much memory).
pub const MAX_DECODE_BYTES: u64 = 100 << 20;

/// Longest file name, in characters.
pub const MAX_FILE_NAME_CHARS: usize = 255;

/// Crop coordinates are in ten-thousandths of the picture's width or height.
pub const CROP_SCALE: u32 = 10_000;

const JPEG_QUALITY: u8 = 82;

/// Pictures that the window can show as they are.
const VIEWABLE_MIMES: &[&str] = &[
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/avif",
];

text_enum!(
    /// What a media item is. Guessed from the file, the user may change it.
    MediaKind {
        Photo = "photo",
        Document = "document",
        Audio = "audio",
        Video = "video",
        Other = "other",
    }
);

/// The record a media item is connected with: `{"person": 3}`, `{"event": 7}`…
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaOwner {
    Person(i64),
    Family(i64),
    Event(i64),
    Source(i64),
    Place(i64),
}

impl MediaOwner {
    fn column(self) -> &'static str {
        match self {
            Self::Person(_) => "person_id",
            Self::Family(_) => "family_id",
            Self::Event(_) => "event_id",
            Self::Source(_) => "source_id",
            Self::Place(_) => "place_id",
        }
    }

    fn table(self) -> &'static str {
        match self {
            Self::Person(_) => "person",
            Self::Family(_) => "family",
            Self::Event(_) => "event",
            Self::Source(_) => "source",
            Self::Place(_) => "place",
        }
    }

    fn id(self) -> i64 {
        match self {
            Self::Person(id)
            | Self::Family(id)
            | Self::Event(id)
            | Self::Source(id)
            | Self::Place(id) => id,
        }
    }

    /// The column of `media_link` that points to the record, and the record's id.
    pub(super) fn column_and_id(self) -> (&'static str, i64) {
        (self.column(), self.id())
    }

    const COLUMNS: [&'static str; 5] = [
        "person_id",
        "family_id",
        "event_id",
        "source_id",
        "place_id",
    ];

    /// Reads the owner from the five owner columns starting at `first`.
    fn from_row(row: &rusqlite::Row<'_>, first: usize) -> rusqlite::Result<Option<Self>> {
        let constructors: [fn(i64) -> Self; 5] = [
            Self::Person,
            Self::Family,
            Self::Event,
            Self::Source,
            Self::Place,
        ];
        for (offset, make) in constructors.into_iter().enumerate() {
            if let Some(id) = row.get::<_, Option<i64>>(first + offset)? {
                return Ok(Some(make(id)));
            }
        }
        Ok(None)
    }
}

/// The square cut out of a picture for a profile photo, in ten-thousandths of the
/// picture's width and height ([`CROP_SCALE`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Crop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl Crop {
    /// The whole picture.
    pub const FULL: Self = Self {
        x: 0,
        y: 0,
        width: CROP_SCALE,
        height: CROP_SCALE,
    };

    fn validate(self) -> AppResult<Self> {
        let fits = self.width > 0
            && self.height > 0
            && self.x.saturating_add(self.width) <= CROP_SCALE
            && self.y.saturating_add(self.height) <= CROP_SCALE;
        if fits {
            Ok(self)
        } else {
            Err(invalid(&format!(
                "the crop {self:?} does not fit the picture"
            )))
        }
    }

    /// "x,y,width,height", as stored in `person.photo_crop` and used in avatar URLs.
    pub fn as_text(self) -> String {
        format!("{},{},{},{}", self.x, self.y, self.width, self.height)
    }

    pub fn parse(text: &str) -> AppResult<Self> {
        let numbers: Vec<u32> = text
            .split(',')
            .map(|part| part.trim().parse::<u32>())
            .collect::<Result<_, _>>()
            .map_err(|_| invalid(&format!("not a crop: {text:?}")))?;
        match numbers[..] {
            [x, y, width, height] => Self {
                x,
                y,
                width,
                height,
            }
            .validate(),
            _ => Err(invalid(&format!("not a crop: {text:?}"))),
        }
    }
}

// ---------------------------------------------------------------------------------
// Files

/// What the app learns about a file before copying it into a tree.
#[derive(Debug, Clone)]
pub struct FileFacts {
    pub sha256: Vec<u8>,
    pub size: u64,
    pub mime: String,
    pub kind: MediaKind,
    pub picture: Option<Picture>,
}

/// A picture the app can read.
#[derive(Debug, Clone)]
pub struct Picture {
    /// A JPEG at most [`THUMBNAIL_PIXELS`] on its longer side.
    pub thumbnail: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// Reads a file: its hash, type and, for a picture, the thumbnail. Needs no tree, so
/// the commands call it before taking the lock.
pub fn inspect_file(path: &Path) -> AppResult<FileFacts> {
    let metadata = fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            format!("{} is not a file", path.display()),
        ));
    }
    let size = metadata.len();
    let extension = extension_of(path);
    if size > MAX_DECODE_BYTES {
        let mut file = File::open(path)?;
        let mut hasher = Sha256::new();
        io::copy(&mut file, &mut HashWriter(&mut hasher))?;
        let mime = mime_for_extension(&extension).to_string();
        return Ok(FileFacts {
            sha256: hasher.finalize().to_vec(),
            size,
            kind: kind_for(&mime),
            mime,
            picture: None,
        });
    }

    let bytes = fs::read(path)?;
    let format = image::guess_format(&bytes).ok();
    let mime = match format {
        Some(format) => format.to_mime_type().to_string(),
        None => mime_for_extension(&extension).to_string(),
    };
    let picture = format.and_then(|_| read_picture(&bytes));
    Ok(FileFacts {
        sha256: Sha256::digest(&bytes).to_vec(),
        size: bytes.len() as u64,
        kind: kind_for(&mime),
        mime,
        picture,
    })
}

struct HashWriter<'a>(&'a mut Sha256);

impl Write for HashWriter<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.update(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// The lower-case extension of a file name, without the dot ("" if there is none).
fn extension_of(path: &Path) -> String {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

/// The file name the user sees, without the folders.
pub fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// The MIME type for a file extension (lower case, without the dot).
pub fn mime_for_extension(extension: &str) -> &'static str {
    match extension {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "odt" => "application/vnd.oasis.opendocument.text",
        "rtf" => "application/rtf",
        "txt" => "text/plain",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "ogg" | "oga" => "audio/ogg",
        "flac" => "audio/flac",
        "wma" => "audio/x-ms-wma",
        "aac" => "audio/aac",
        "opus" => "audio/opus",
        "mp4" => "video/mp4",
        "m4v" => "video/x-m4v",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mkv" => "video/x-matroska",
        "wmv" => "video/x-ms-wmv",
        "webm" => "video/webm",
        "mpg" | "mpeg" => "video/mpeg",
        "3gp" => "video/3gpp",
        _ => "application/octet-stream",
    }
}

/// The kind of media a MIME type suggests.
pub fn kind_for(mime: &str) -> MediaKind {
    const DOCUMENTS: &[&str] = &[
        "application/pdf",
        "application/msword",
        "application/rtf",
        "text/plain",
        "application/vnd.ms-excel",
    ];
    if mime.starts_with("image/") {
        MediaKind::Photo
    } else if mime.starts_with("video/") {
        MediaKind::Video
    } else if mime.starts_with("audio/") {
        MediaKind::Audio
    } else if DOCUMENTS.contains(&mime)
        || mime.starts_with("application/vnd.openxmlformats-officedocument.")
        || mime.starts_with("application/vnd.oasis.opendocument.")
    {
        MediaKind::Document
    } else {
        MediaKind::Other
    }
}

/// Decodes a picture and turns it the right way up (EXIF orientation).
fn decode_picture(bytes: &[u8]) -> Option<DynamicImage> {
    let mut decoder = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let orientation = decoder.orientation().ok();
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    Some(image)
}

fn read_picture(bytes: &[u8]) -> Option<Picture> {
    let image = decode_picture(bytes)?;
    Some(Picture {
        thumbnail: encode_jpeg(&image.thumbnail(THUMBNAIL_PIXELS, THUMBNAIL_PIXELS))?,
        width: image.width(),
        height: image.height(),
    })
}

/// A JPEG of the picture; transparent parts become white.
fn encode_jpeg(image: &DynamicImage) -> Option<Vec<u8>> {
    let rgb = if image.color().has_alpha() {
        let rgba = image.to_rgba8();
        RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
            let [r, g, b, a] = rgba.get_pixel(x, y).0;
            let over_white = |channel: u8| {
                let alpha = u32::from(a);
                ((u32::from(channel) * alpha + 255 * (255 - alpha)) / 255) as u8
            };
            image::Rgb([over_white(r), over_white(g), over_white(b)])
        })
    } else {
        image.to_rgb8()
    };
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY)
        .encode_image(&rgb)
        .ok()?;
    Some(out)
}

/// A square profile photo cut out of a picture.
pub fn make_avatar(bytes: &[u8], crop: Crop) -> Option<Vec<u8>> {
    let image = decode_picture(bytes)?;
    let (width, height) = (u64::from(image.width()), u64::from(image.height()));
    let scale = u64::from(CROP_SCALE);
    let x = u64::from(crop.x) * width / scale;
    let y = u64::from(crop.y) * height / scale;
    let w = (u64::from(crop.width) * width / scale).clamp(1, width - x.min(width - 1));
    let h = (u64::from(crop.height) * height / scale).clamp(1, height - y.min(height - 1));
    let part = image.crop_imm(x as u32, y as u32, w as u32, h as u32);
    encode_jpeg(&part.resize_exact(AVATAR_PIXELS, AVATAR_PIXELS, FilterType::Triangle))
}

/// A JPEG for viewing a picture that the window cannot show as it is (e.g. TIFF).
pub fn make_preview(bytes: &[u8]) -> Option<Vec<u8>> {
    let image = decode_picture(bytes)?;
    let image = if image.width().max(image.height()) > PREVIEW_PIXELS {
        image.resize(PREVIEW_PIXELS, PREVIEW_PIXELS, FilterType::Triangle)
    } else {
        image
    };
    encode_jpeg(&image)
}

/// Whether the window can show pictures of this type as they are.
pub fn is_viewable_as_is(mime: &str) -> bool {
    VIEWABLE_MIMES.contains(&mime)
}

/// The key of a stored file in URLs: its SHA-256 in hex.
pub fn file_key(sha256: &[u8]) -> String {
    sha256.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn parse_key(key: &str) -> Option<Vec<u8>> {
    if key.len() != 64 || !key.is_ascii() {
        return None;
    }
    (0..32)
        .map(|index| u8::from_str_radix(&key[index * 2..index * 2 + 2], 16).ok())
        .collect()
}

/// A name that Windows accepts for a file written from the tree: no folders, no
/// forbidden characters, not a reserved name. Falls back to `file-<id>`.
pub fn safe_file_name(name: &str, id: i64) -> String {
    const FORBIDDEN: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    const RESERVED: &[&str] = &[
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .map(|c| {
            if FORBIDDEN.contains(&c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .take(MAX_FILE_NAME_CHARS)
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    let base = cleaned.split('.').next().unwrap_or("").trim_end();
    if cleaned.is_empty() || cleaned.chars().all(|c| c == '.') {
        format!("file-{id}")
    } else if RESERVED
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(base))
    {
        format!("_{cleaned}")
    } else {
        cleaned
    }
}

/// The only types Windows is asked to open (spec 5.8): none of them runs as a program.
const OPENABLE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif",
    "pdf", "mp3", "wav", "m4a", "ogg", "oga", "flac", "aac", "opus", "wma", "mp4", "m4v", "mov",
    "avi", "mkv", "webm", "wmv", "mpg", "mpeg", "3gp", "txt", "rtf", "doc", "docx", "odt", "xls",
    "xlsx", "ods",
];

/// Whether a file written under `name` (see [`safe_file_name`]) may be opened.
fn is_openable(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, extension)| {
        OPENABLE_EXTENSIONS
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(extension))
    })
}

/// Marks a file as downloaded from the internet (zone 3), so that Windows and Office
/// treat it with care. File systems without streams cannot keep the mark.
pub(crate) fn mark_of_the_web(path: &Path) {
    if cfg!(windows) {
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        let _ = fs::write(stream, "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
}

/// "IMG.jpg", or "IMG (2).jpg", "IMG (3).jpg"… if that name is taken in `folder` or
/// in `used` (compared ignoring case, as Windows does).
fn unique_name(folder: &Path, name: &str, used: &mut HashSet<String>) -> PathBuf {
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > 0 => (&name[..dot], &name[dot..]),
        _ => (name, ""),
    };
    let mut candidate = name.to_string();
    let mut number = 1;
    while used.contains(&candidate.to_lowercase()) || folder.join(&candidate).exists() {
        number += 1;
        candidate = format!("{stem} ({number}){extension}");
    }
    used.insert(candidate.to_lowercase());
    folder.join(candidate)
}

/// Reads until `buf` is full or the file ends. Returns how many bytes were read.
fn read_full(file: &mut File, buf: &mut [u8]) -> io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match file.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(read) => filled += read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(filled)
}

/// A stored file as the protocol needs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredFileRow {
    pub id: i64,
    pub mime: String,
    pub has_thumbnail: bool,
}

/// Deletes the stored files (and cached profile photos) that nothing uses, then gives
/// the free space back to the file system. Only safe while the history is empty: when
/// the tree is opened or closed.
pub(super) fn collect_garbage(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "BEGIN;
         DELETE FROM media_avatar WHERE NOT EXISTS (
             SELECT 1 FROM person JOIN media ON media.id = person.photo_id
             WHERE media.file_id = media_avatar.file_id AND person.photo_crop = media_avatar.crop);
         DELETE FROM media_chunk WHERE file_id NOT IN (SELECT file_id FROM media);
         DELETE FROM media_file WHERE id NOT IN (SELECT file_id FROM media);
         COMMIT;",
    )?;
    let free_pages: i64 = conn.pragma_query_value(None, "freelist_count", |row| row.get(0))?;
    if free_pages > 0 {
        // With auto_vacuum = INCREMENTAL this shrinks the file. It frees one page per
        // row it returns, so all rows must be read.
        let mut stmt = conn.prepare("PRAGMA incremental_vacuum")?;
        let mut rows = stmt.query([])?;
        while rows.next()?.is_some() {}
    }
    Ok(())
}

/// Removes the temporary copies left by earlier runs (e.g. after a crash).
pub fn clean_temp_root() {
    let _ = fs::remove_dir_all(temp_root());
}

/// Where the copies opened in other programs go: `%TEMP%\Dzhins`.
fn temp_root() -> PathBuf {
    std::env::temp_dir().join("Dzhins")
}

/// A new folder for the temporary copies of one open tree.
pub(super) fn new_temp_folder() -> PathBuf {
    temp_root().join(format!("{}-{}", std::process::id(), now_millis()))
}

// ---------------------------------------------------------------------------------
// Media items

/// A file copied into the tree that is not a media item yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFile {
    pub file_id: i64,
    pub file_name: String,
    pub kind: MediaKind,
}

/// Everything the media form changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaData {
    pub kind: MediaKind,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub date: Option<DateValue>,
    #[serde(default)]
    pub place: Option<PlaceRef>,
    #[serde(default)]
    pub description: String,
    /// A formatted note (HTML; "" for none).
    #[serde(default)]
    pub note: String,
    /// The records the media item is connected with, in the order they were added.
    #[serde(default)]
    pub links: Vec<MediaOwner>,
    /// The people marked on the photo (each also in `links`).
    #[serde(default)]
    pub tags: Vec<PhotoTag>,
}

/// A person marked on a photo (spec 5.8): a rectangle in ten-thousandths of the
/// picture, like a crop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoTag {
    pub person_id: i64,
    pub area: Crop,
}

impl MediaData {
    fn cleaned(self) -> AppResult<Self> {
        let place = match self.place {
            Some(PlaceRef::New(path)) if path.trim().is_empty() => None,
            Some(PlaceRef::New(path)) => Some(PlaceRef::New(path.trim().to_string())),
            other => other,
        };
        let mut seen = HashSet::new();
        let mut links: Vec<MediaOwner> = self
            .links
            .into_iter()
            .filter(|owner| seen.insert(*owner))
            .collect();
        // One tag per person (the last one), and a tagged person is linked.
        let mut tags: Vec<PhotoTag> = Vec::new();
        for tag in self.tags.into_iter().rev() {
            tag.area.validate()?;
            if tags.iter().any(|other| other.person_id == tag.person_id) {
                continue;
            }
            let owner = MediaOwner::Person(tag.person_id);
            if seen.insert(owner) {
                links.push(owner);
            }
            tags.push(tag);
        }
        tags.reverse();
        Ok(Self {
            kind: self.kind,
            title: trimmed_text(&self.title, MAX_DETAIL_CHARS, "media title")?,
            date: self.date.map(DateValue::cleaned).transpose()?.flatten(),
            place,
            description: trimmed_text(&self.description, MAX_DESCRIPTION_CHARS, "description")?,
            note: cleaned_note(&self.note)?,
            links,
            tags,
        })
    }
}

/// The stored file of a media item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    /// For the `media:` URLs.
    pub key: String,
    pub size: i64,
    pub mime: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub thumbnail: bool,
    /// Whether the app can show the picture (as it is or converted).
    pub viewable: bool,
}

/// A record a media item is connected with, described for the media form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkInfo {
    pub owner: MediaOwner,
    /// The person whose profile shows the record (for a couple: the first partner).
    pub person_id: Option<i64>,
    /// The main name of the person, or of each partner of the couple.
    pub names: Vec<NameFields>,
    /// For an event: its kind and date.
    pub event_kind: Option<EventKind>,
    pub event_custom_kind: String,
    pub event_both_rites: bool,
    pub event_date: Option<DateValue>,
    /// For a source or a place: its title ("Баня, Пловдив, България").
    pub title: String,
}

/// A media item as the media form gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub id: i64,
    #[serde(flatten)]
    pub data: MediaData,
    pub file_name: String,
    pub added_at: i64,
    pub file: FileInfo,
    /// The records of `data.links`, described.
    pub link_info: Vec<LinkInfo>,
}

/// A media item in the gallery and in the media row of a record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSummary {
    pub id: i64,
    pub kind: MediaKind,
    pub title: String,
    pub file_name: String,
    pub date: Option<DateValue>,
    pub date_sort: Option<i64>,
    pub description: String,
    pub added_at: i64,
    pub key: String,
    pub thumbnail: bool,
    pub size: i64,
    pub link_count: i64,
    /// The size of a picture in pixels (turned the right way up).
    pub width: Option<i64>,
    pub height: Option<i64>,
    /// In a person's media row: where the person is marked on the photo.
    pub tag: Option<Crop>,
}

/// The profile photo of a person.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePhoto {
    pub media_id: i64,
    /// The key of the picture's file, for the avatar URL.
    pub key: String,
    pub crop: Crop,
}

/// A photo chosen as a profile photo, with the square cut out of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoChoice {
    pub media_id: i64,
    pub crop: Crop,
}

const SUMMARY_COLUMNS: &str = "media.id, media.kind, media.title, media.file_name, media.date,
     media.date_sort, media.description, media.added_at, media_file.sha256,
     media_file.thumbnail IS NOT NULL, media_file.size,
     (SELECT count(*) FROM media_link WHERE media_link.media_id = media.id),
     media_file.width, media_file.height";

/// A summary with its kind, date and tag still as stored (parsed by `summaries`, which
/// can return our errors).
type SummaryRow = (MediaSummary, String, Option<String>, Option<String>);

fn summary_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SummaryRow> {
    let summary = MediaSummary {
        id: row.get(0)?,
        kind: MediaKind::Other,
        title: row.get(2)?,
        file_name: row.get(3)?,
        date: None,
        date_sort: row.get(5)?,
        description: row.get(6)?,
        added_at: row.get(7)?,
        key: file_key(&row.get::<_, Vec<u8>>(8)?),
        thumbnail: row.get(9)?,
        size: row.get(10)?,
        link_count: row.get(11)?,
        width: row.get(12)?,
        height: row.get(13)?,
        tag: None,
    };
    // Only the media rows of a person select the tag of the link.
    let tag = row.get::<_, Option<String>>(14).ok().flatten();
    Ok((summary, row.get(1)?, row.get(4)?, tag))
}

fn summaries(stmt: &mut rusqlite::Statement<'_>, id: Option<i64>) -> AppResult<Vec<MediaSummary>> {
    let rows = match id {
        Some(id) => stmt.query_map([id], summary_from_row)?,
        None => stmt.query_map([], summary_from_row)?,
    };
    let mut items = Vec::new();
    for row in rows {
        let (mut summary, kind, date, tag) = row?;
        summary.kind = MediaKind::parse(&kind)?;
        summary.date = date_from_column(date)?;
        summary.tag = tag.as_deref().map(Crop::parse).transpose()?;
        items.push(summary);
    }
    Ok(items)
}

impl TreeFile {
    /// Copies a file into the tree (outside the history), unless the same contents are
    /// already there. Returns the id of the stored file. `facts` come from
    /// [`inspect_file`]; if the file changed since, nothing is stored.
    pub fn store_file(&mut self, path: &Path, facts: &FileFacts) -> AppResult<i64> {
        if let Some(id) = self
            .conn
            .query_row(
                "SELECT id FROM media_file WHERE sha256 = ?1",
                [&facts.sha256],
                |row| row.get(0),
            )
            .optional()?
        {
            return Ok(id);
        }
        let tx = self.conn.transaction()?;
        let picture = facts.picture.as_ref();
        tx.execute(
            "INSERT INTO media_file (sha256, size, mime, thumbnail, width, height)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                facts.sha256,
                i64::try_from(facts.size).unwrap_or(i64::MAX),
                facts.mime,
                picture.map(|p| &p.thumbnail),
                picture.map(|p| p.width),
                picture.map(|p| p.height),
            ],
        )?;
        let file_id = tx.last_insert_rowid();
        let mut file = File::open(path)?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0_u8; CHUNK_BYTES];
        let mut total = 0_u64;
        {
            let mut insert = tx.prepare_cached(
                "INSERT INTO media_chunk (file_id, seq, data) VALUES (?1, ?2, ?3)",
            )?;
            for seq in 0_i64.. {
                let read = read_full(&mut file, &mut buffer)?;
                if read == 0 {
                    break;
                }
                hasher.update(&buffer[..read]);
                insert.execute(rusqlite::params![file_id, seq, &buffer[..read]])?;
                total += read as u64;
            }
        }
        if hasher.finalize().as_slice() != facts.sha256.as_slice() || total != facts.size {
            // Dropping the transaction rolls it back.
            return Err(AppError::new(
                ErrorCode::Io,
                format!("{} changed while it was being added", path.display()),
            ));
        }
        tx.commit()?;
        Ok(file_id)
    }

    /// Adds a media item for each stored file, all in one undo step, and connects them
    /// with `owner` if given. Returns the new ids.
    pub fn create_media(
        &mut self,
        files: Vec<StoredFile>,
        owner: Option<MediaOwner>,
    ) -> AppResult<Vec<i64>> {
        let files = files
            .into_iter()
            .map(|file| {
                let name = trimmed_text(&file.file_name, MAX_FILE_NAME_CHARS, "file name")?;
                Ok(StoredFile {
                    file_name: name,
                    ..file
                })
            })
            .collect::<AppResult<Vec<_>>>()?;
        let label = match files.as_slice() {
            [] => return Ok(Vec::new()),
            [file] => ChangeLabel::new(Action::AddMedia, file.file_name.clone()),
            many => ChangeLabel::new(Action::AddMediaFiles, many.len().to_string()),
        };
        let added_at = now();
        self.edit(label, |edit| {
            if let Some(owner) = owner {
                ensure_owner(edit.conn(), owner)?;
            }
            let mut ids = Vec::with_capacity(files.len());
            for file in &files {
                let exists: bool = edit
                    .conn()
                    .query_row(
                        "SELECT 1 FROM media_file WHERE id = ?1",
                        [file.file_id],
                        |_| Ok(()),
                    )
                    .optional()?
                    .is_some();
                if !exists {
                    return Err(missing("media file", file.file_id));
                }
                let id = edit.insert(
                    "media",
                    &[
                        ("file_id", file.file_id.into()),
                        ("kind", file.kind.into()),
                        ("file_name", Value::Text(file.file_name.clone())),
                        ("added_at", added_at.into()),
                    ],
                )?;
                if let Some(owner) = owner {
                    insert_link(edit, id, owner)?;
                }
                ids.push(id);
            }
            Ok(ids)
        })
    }

    /// Every media item, newest first.
    pub fn list_media(&self) -> AppResult<Vec<MediaSummary>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {SUMMARY_COLUMNS} FROM media
             JOIN media_file ON media_file.id = media.file_id
             ORDER BY media.id DESC"
        ))?;
        summaries(&mut stmt, None)
    }

    /// The media of each record, by date (undated last), then in the order added.
    pub fn owner_media(&self, owners: &[MediaOwner]) -> AppResult<Vec<Vec<MediaSummary>>> {
        owners
            .iter()
            .map(|owner| {
                let mut stmt = self.conn.prepare_cached(&format!(
                    "SELECT {SUMMARY_COLUMNS}, media_link.tag FROM media_link
                     JOIN media ON media.id = media_link.media_id
                     JOIN media_file ON media_file.id = media.file_id
                     WHERE media_link.{} = ?1
                     ORDER BY media.date_sort IS NULL, media.date_sort, media_link.id",
                    owner.column()
                ))?;
                summaries(&mut stmt, Some(owner.id()))
            })
            .collect()
    }

    pub fn get_media(&self, id: i64) -> AppResult<Media> {
        let conn = &self.conn;
        let row = conn
            .query_row(
                "SELECT media.kind, media.title, media.date, media.place_id, media.description,
                        media.note, media.file_name, media.added_at, media_file.sha256,
                        media_file.size, media_file.mime, media_file.width, media_file.height,
                        media_file.thumbnail IS NOT NULL
                 FROM media JOIN media_file ON media_file.id = media.file_id
                 WHERE media.id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<i64>>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, i64>(7)?,
                        (
                            row.get::<_, Vec<u8>>(8)?,
                            row.get::<_, i64>(9)?,
                            row.get::<_, String>(10)?,
                            row.get::<_, Option<i64>>(11)?,
                            row.get::<_, Option<i64>>(12)?,
                            row.get::<_, bool>(13)?,
                        ),
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| missing("media", id))?;
        let (kind, title, date, place_id, description, note, file_name, added_at, file) = row;
        let (sha256, size, mime, width, height, thumbnail) = file;
        let links = links_of(conn, id)?;
        let link_info = describe_links(conn, &links.iter().map(|(_, o)| *o).collect::<Vec<_>>())?;
        Ok(Media {
            id,
            data: MediaData {
                kind: MediaKind::parse(&kind)?,
                title,
                date: date_from_column(date)?,
                place: place_id.map(PlaceRef::Id),
                description,
                note,
                links: links.into_iter().map(|(_, owner)| owner).collect(),
                tags: photo_tags(conn, id)?,
            },
            file_name,
            added_at,
            file: FileInfo {
                key: file_key(&sha256),
                size,
                viewable: thumbnail || is_viewable_as_is(&mime),
                mime,
                width,
                height,
                thumbnail,
            },
            link_info,
        })
    }

    /// Saves the media form: the fields and the records it is connected with.
    pub fn update_media(&mut self, id: i64, data: MediaData) -> AppResult<()> {
        let data = data.cleaned()?;
        let file_name = self.get_media(id)?.file_name;
        let subject = if data.title.is_empty() {
            file_name
        } else {
            data.title.clone()
        };
        self.edit(ChangeLabel::new(Action::EditMedia, subject), |edit| {
            let place_id = match &data.place {
                None => Value::Null,
                Some(PlaceRef::Id(place)) => {
                    if !place_exists(edit.conn(), *place)? {
                        return Err(missing("place", *place));
                    }
                    Value::Integer(*place)
                }
                Some(PlaceRef::New(path)) => Value::Integer(resolve_place(edit, path)?),
            };
            let [date, date_sort] = date_values(data.date.as_ref())?;
            edit.update(
                "media",
                id,
                &[
                    ("kind", data.kind.into()),
                    ("title", Value::Text(data.title.clone())),
                    ("date", date),
                    ("date_sort", date_sort),
                    ("place_id", place_id),
                    ("description", Value::Text(data.description.clone())),
                    ("note", Value::Text(data.note.clone())),
                ],
            )?;
            let existing = links_of(edit.conn(), id)?;
            for (link, owner) in &existing {
                if !data.links.contains(owner) {
                    delete_link(edit, *link, id, *owner)?;
                }
            }
            for owner in &data.links {
                if !existing.iter().any(|(_, old)| old == owner) {
                    ensure_owner(edit.conn(), *owner)?;
                    insert_link(edit, id, *owner)?;
                }
            }
            for (link, owner) in links_of(edit.conn(), id)? {
                let MediaOwner::Person(person) = owner else {
                    continue;
                };
                let wanted = data
                    .tags
                    .iter()
                    .find(|tag| tag.person_id == person)
                    .map(|tag| tag.area.as_text());
                let stored: Option<String> = edit.conn().query_row(
                    "SELECT tag FROM media_link WHERE id = ?1",
                    [link],
                    |row| row.get(0),
                )?;
                if stored != wanted {
                    let value = wanted.map_or(Value::Null, Value::Text);
                    edit.update("media_link", link, &[("tag", value)])?;
                }
            }
            Ok(())
        })
    }

    /// Deletes a media item and its links. Its file stays in the tree until the tree
    /// is closed, so the delete can be undone.
    pub fn delete_media(&mut self, id: i64) -> AppResult<()> {
        let media = self.get_media(id)?;
        let subject = if media.data.title.is_empty() {
            media.file_name
        } else {
            media.data.title
        };
        self.edit(ChangeLabel::new(Action::DeleteMedia, subject), |edit| {
            for (link, owner) in links_of(edit.conn(), id)? {
                delete_link(edit, link, id, owner)?;
            }
            for person in people_with_photo(edit.conn(), id)? {
                clear_photo(edit, person)?;
            }
            edit.delete("media", id)
        })
    }

    /// Connects media items with a record in one undo step. Items that already are
    /// connected with it stay as they are.
    pub fn link_media(&mut self, ids: &[i64], owner: MediaOwner) -> AppResult<()> {
        let subject = owner_subject(&self.conn, owner)?;
        self.edit(ChangeLabel::new(Action::LinkMedia, subject), |edit| {
            ensure_owner(edit.conn(), owner)?;
            for &id in ids {
                if !row_exists(edit.conn(), "media", id)? {
                    return Err(missing("media", id));
                }
                if link_id(edit.conn(), id, owner)?.is_none() {
                    insert_link(edit, id, owner)?;
                }
            }
            Ok(())
        })
    }

    /// Takes a media item off a record. The item stays in the tree.
    pub fn unlink_media(&mut self, id: i64, owner: MediaOwner) -> AppResult<()> {
        let subject = owner_subject(&self.conn, owner)?;
        self.edit(ChangeLabel::new(Action::UnlinkMedia, subject), |edit| {
            let link = link_id(edit.conn(), id, owner)?.ok_or_else(|| missing("media link", id))?;
            delete_link(edit, link, id, owner)
        })
    }

    /// Sets or removes the profile photo of a person. A photo that is not connected
    /// with the person yet gets connected.
    pub fn set_profile_photo(&mut self, person: i64, photo: Option<PhotoChoice>) -> AppResult<()> {
        if let Some(choice) = photo {
            choice.crop.validate()?;
        }
        let subject = main_name(&self.conn, person)?.short();
        self.edit(ChangeLabel::new(Action::EditPhoto, subject), |edit| {
            if !person_exists(edit.conn(), person)? {
                return Err(person_missing(person));
            }
            let values = match photo {
                None => [("photo_id", Value::Null), ("photo_crop", Value::Null)],
                Some(PhotoChoice { media_id, crop }) => {
                    let picture: Option<bool> = edit
                        .conn()
                        .query_row(
                            "SELECT media_file.thumbnail IS NOT NULL FROM media
                             JOIN media_file ON media_file.id = media.file_id
                             WHERE media.id = ?1",
                            [media_id],
                            |row| row.get(0),
                        )
                        .optional()?;
                    match picture {
                        None => return Err(missing("media", media_id)),
                        Some(false) => {
                            return Err(invalid("a profile photo must be a picture"));
                        }
                        Some(true) => {}
                    }
                    let owner = MediaOwner::Person(person);
                    if link_id(edit.conn(), media_id, owner)?.is_none() {
                        insert_link(edit, media_id, owner)?;
                    }
                    [
                        ("photo_id", media_id.into()),
                        ("photo_crop", Value::Text(crop.as_text())),
                    ]
                }
            };
            edit.update("person", person, &values)?;
            if edit.has_changes() {
                edit.update("person", person, &[("updated_at", now().into())])?;
            }
            Ok(())
        })
    }

    /// The person, their events, their couples and the couples' events: everything a
    /// media item can be connected with through this person.
    pub fn link_targets(&self, person: i64) -> AppResult<Vec<LinkInfo>> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        let mut owners = vec![MediaOwner::Person(person)];
        owners.extend(
            owner_events(&self.conn, EventOwner::Person(person))?
                .into_iter()
                .filter_map(|event| event.id.map(MediaOwner::Event)),
        );
        for couple in self.person_family(person)?.couples {
            owners.push(MediaOwner::Family(couple.id));
            owners.extend(
                owner_events(&self.conn, EventOwner::Family(couple.id))?
                    .into_iter()
                    .filter_map(|event| event.id.map(MediaOwner::Event)),
            );
        }
        describe_links(&self.conn, &owners)
    }

    /// The profile photo of a person, if they have one.
    pub fn profile_photo(&self, person: i64) -> AppResult<Option<ProfilePhoto>> {
        profile_photo(&self.conn, person)
    }

    /// The stored file with this key.
    pub fn file_by_key(&self, key: &str) -> AppResult<Option<StoredFileRow>> {
        let Some(sha256) = parse_key(key) else {
            return Ok(None);
        };
        Ok(self
            .conn
            .query_row(
                "SELECT id, mime, thumbnail IS NOT NULL FROM media_file WHERE sha256 = ?1",
                [sha256],
                |row| {
                    Ok(StoredFileRow {
                        id: row.get(0)?,
                        mime: row.get(1)?,
                        has_thumbnail: row.get(2)?,
                    })
                },
            )
            .optional()?)
    }

    pub fn thumbnail(&self, file_id: i64) -> AppResult<Option<Vec<u8>>> {
        Ok(self
            .conn
            .query_row(
                "SELECT thumbnail FROM media_file WHERE id = ?1",
                [file_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten())
    }

    /// Writes the contents of a stored file to `out`, part by part.
    pub fn write_file(&self, file_id: i64, out: &mut impl Write) -> AppResult<()> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT data FROM media_chunk WHERE file_id = ?1 ORDER BY seq")?;
        let mut rows = stmt.query([file_id])?;
        while let Some(row) = rows.next()? {
            out.write_all(row.get_ref(0)?.as_blob().map_err(rusqlite::Error::from)?)?;
        }
        Ok(())
    }

    /// The size of a stored file in bytes.
    pub fn file_size(&self, file_id: i64) -> AppResult<i64> {
        Ok(self.conn.query_row(
            "SELECT size FROM media_file WHERE id = ?1",
            [file_id],
            |row| row.get(0),
        )?)
    }

    /// The whole contents of a stored file, for showing a picture.
    pub fn read_file(&self, file_id: i64) -> AppResult<Vec<u8>> {
        let mut bytes = Vec::new();
        self.write_file(file_id, &mut bytes)?;
        Ok(bytes)
    }

    pub fn cached_avatar(&self, file_id: i64, crop: Crop) -> AppResult<Option<Vec<u8>>> {
        Ok(self
            .conn
            .query_row(
                "SELECT data FROM media_avatar WHERE file_id = ?1 AND crop = ?2",
                rusqlite::params![file_id, crop.as_text()],
                |row| row.get(0),
            )
            .optional()?)
    }

    /// Keeps a profile photo made by [`make_avatar`] (outside the history).
    pub fn cache_avatar(&self, file_id: i64, crop: Crop, data: &[u8]) -> AppResult<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO media_avatar (file_id, crop, data) VALUES (?1, ?2, ?3)",
            rusqlite::params![file_id, crop.as_text(), data],
        )?;
        Ok(())
    }

    /// Writes a media item's file to the temporary folder of this tree (deleted when
    /// the tree closes) and returns its path, for opening it in another program.
    /// Fails with [`ErrorCode::BlockedType`] for a type that is not safe to open.
    pub fn temp_copy(&mut self, id: i64) -> AppResult<PathBuf> {
        let (file_id, file_name, sha256): (i64, String, Vec<u8>) = self
            .conn
            .query_row(
                "SELECT media.file_id, media.file_name, media_file.sha256 FROM media
                 JOIN media_file ON media_file.id = media.file_id WHERE media.id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or_else(|| missing("media", id))?;
        let name = safe_file_name(&file_name, id);
        if !is_openable(&name) {
            return Err(AppError::new(ErrorCode::BlockedType, name));
        }
        let folder = self
            .temp_folder
            .get_or_insert_with(new_temp_folder)
            .join(&file_key(&sha256)[..16]);
        let path = folder.join(name);
        if !path.is_file() {
            fs::create_dir_all(&folder)?;
            // Written under another name first, so a half-written copy is never opened.
            let partial = folder.join(".partial");
            let mut out = io::BufWriter::new(File::create(&partial)?);
            self.write_file(file_id, &mut out)?;
            out.into_inner()
                .map_err(|error| error.into_error())?
                .sync_all()?;
            // The mark stays with the file when it is renamed.
            mark_of_the_web(&partial);
            fs::rename(&partial, &path)?;
        }
        Ok(path)
    }

    /// Writes a media item's file to `path`, the place the user chose. Nothing is
    /// replaced unless the whole file could be written.
    pub fn save_media(&self, id: i64, path: &Path) -> AppResult<()> {
        if !path.is_absolute() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                format!("not a full path: {}", path.display()),
            ));
        }
        let file_id: i64 = self
            .conn
            .query_row("SELECT file_id FROM media WHERE id = ?1", [id], |row| {
                row.get(0)
            })
            .optional()?
            .ok_or_else(|| missing("media", id))?;
        let mut partial = path.as_os_str().to_owned();
        partial.push(".partial");
        let partial = PathBuf::from(partial);
        let mut out = io::BufWriter::new(File::create_new(&partial)?);
        // The mark stays with the file when it is renamed.
        mark_of_the_web(&partial);
        let written = self
            .write_file(file_id, &mut out)
            .and_then(|()| Ok(out.flush()?))
            .and_then(|()| {
                drop(out);
                Ok(fs::rename(&partial, path)?)
            });
        if written.is_err() {
            let _ = fs::remove_file(&partial);
        }
        written
    }

    /// Writes the file of every media item into `folder` under its original name.
    /// Taken names get " (2)", " (3)"…; nothing is overwritten. Returns how many files
    /// were written.
    pub fn export_files(&self, folder: &Path) -> AppResult<usize> {
        fs::create_dir_all(folder)?;
        let items: Vec<(i64, i64, String)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id, file_id, file_name FROM media ORDER BY id")?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
            rows.collect::<Result<_, _>>()?
        };
        let mut used = HashSet::new();
        for (id, file_id, file_name) in &items {
            let path = unique_name(folder, &safe_file_name(file_name, *id), &mut used);
            let mut out = io::BufWriter::new(File::create_new(&path)?);
            // Marked first, so a file left by a failed export has the mark too.
            mark_of_the_web(&path);
            self.write_file(*file_id, &mut out)?;
            out.flush()?;
        }
        Ok(items.len())
    }
}

/// The profile photo of a person, if they have one.
pub(super) fn profile_photo(conn: &Connection, person: i64) -> AppResult<Option<ProfilePhoto>> {
    conn.prepare_cached(
        "SELECT media.id, media_file.sha256, person.photo_crop FROM person
             JOIN media ON media.id = person.photo_id
             JOIN media_file ON media_file.id = media.file_id
             WHERE person.id = ?1",
    )?
    .query_row([person], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
    .optional()?
    .map(photo_from_row)
    .transpose()
}

/// The profile photos of everybody, read at once (see `people::all_briefs`).
pub(super) fn profile_photos(conn: &Connection) -> AppResult<HashMap<i64, ProfilePhoto>> {
    let mut stmt = conn.prepare(
        "SELECT person.id, media.id, media_file.sha256, person.photo_crop FROM person
             JOIN media ON media.id = person.photo_id
             JOIN media_file ON media_file.id = media.file_id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            (row.get(1)?, row.get(2)?, row.get(3)?),
        ))
    })?;
    let mut photos = HashMap::new();
    for row in rows {
        let (person, photo) = row?;
        photos.insert(person, photo_from_row(photo)?);
    }
    Ok(photos)
}

fn photo_from_row(
    (media_id, sha256, crop): (i64, Vec<u8>, Option<String>),
) -> AppResult<ProfilePhoto> {
    Ok(ProfilePhoto {
        media_id,
        key: file_key(&sha256),
        crop: match crop {
            Some(text) => Crop::parse(&text)?,
            None => Crop::FULL,
        },
    })
}

/// The people marked on a photo, in the order they were linked.
fn photo_tags(conn: &Connection, media: i64) -> AppResult<Vec<PhotoTag>> {
    let mut stmt = conn.prepare_cached(
        "SELECT person_id, tag FROM media_link
         WHERE media_id = ?1 AND tag IS NOT NULL ORDER BY id",
    )?;
    let rows = stmt.query_map([media], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut tags = Vec::new();
    for row in rows {
        let (person_id, area) = row?;
        tags.push(PhotoTag {
            person_id,
            area: Crop::parse(&area)?,
        });
    }
    Ok(tags)
}

/// The links of a media item: (link id, record), in the order they were added.
fn links_of(conn: &Connection, media: i64) -> AppResult<Vec<(i64, MediaOwner)>> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id, {} FROM media_link WHERE media_id = ?1 ORDER BY id",
        MediaOwner::COLUMNS.join(", ")
    ))?;
    let rows = stmt.query_map([media], |row| {
        Ok((row.get::<_, i64>(0)?, MediaOwner::from_row(row, 1)?))
    })?;
    let mut links = Vec::new();
    for row in rows {
        if let (link, Some(owner)) = row? {
            links.push((link, owner));
        }
    }
    Ok(links)
}

fn link_id(conn: &Connection, media: i64, owner: MediaOwner) -> AppResult<Option<i64>> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT id FROM media_link WHERE media_id = ?1 AND {} = ?2",
            owner.column()
        ))?
        .query_row([media, owner.id()], |row| row.get(0))
        .optional()?)
}

pub(super) fn insert_link(edit: &mut Edit<'_>, media: i64, owner: MediaOwner) -> AppResult<i64> {
    edit.insert(
        "media_link",
        &[
            ("media_id", media.into()),
            (owner.column(), owner.id().into()),
        ],
    )
}

/// Deletes a link. A person taken off their profile photo loses the profile photo.
fn delete_link(edit: &mut Edit<'_>, link: i64, media: i64, owner: MediaOwner) -> AppResult<()> {
    edit.delete("media_link", link)?;
    if let MediaOwner::Person(person) = owner {
        let photo: Option<i64> = edit.conn().query_row(
            "SELECT photo_id FROM person WHERE id = ?1",
            [person],
            |row| row.get(0),
        )?;
        if photo == Some(media) {
            clear_photo(edit, person)?;
        }
    }
    Ok(())
}

/// Takes all media off a record that is about to be deleted. The media stay.
pub(super) fn unlink_all(edit: &mut Edit<'_>, owner: MediaOwner) -> AppResult<()> {
    let links: Vec<i64> = {
        let mut stmt = edit.conn().prepare_cached(&format!(
            "SELECT id FROM media_link WHERE {} = ?1 ORDER BY id",
            owner.column()
        ))?;
        let rows = stmt.query_map([owner.id()], |row| row.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    for link in links {
        edit.delete("media_link", link)?;
    }
    Ok(())
}

fn people_with_photo(conn: &Connection, media: i64) -> AppResult<Vec<i64>> {
    let mut stmt = conn.prepare_cached("SELECT id FROM person WHERE photo_id = ?1 ORDER BY id")?;
    let rows = stmt.query_map([media], |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn clear_photo(edit: &mut Edit<'_>, person: i64) -> AppResult<()> {
    edit.update(
        "person",
        person,
        &[("photo_id", Value::Null), ("photo_crop", Value::Null)],
    )
}

fn ensure_owner(conn: &Connection, owner: MediaOwner) -> AppResult<()> {
    if row_exists(conn, owner.table(), owner.id())? {
        Ok(())
    } else {
        Err(missing(owner.table(), owner.id()))
    }
}

fn row_exists(conn: &Connection, table: &str, id: i64) -> AppResult<bool> {
    Ok(conn
        .prepare_cached(&format!("SELECT 1 FROM {table} WHERE id = ?1"))?
        .query_row([id], |_| Ok(()))
        .optional()?
        .is_some())
}

/// What the undo button says about a record: a name, a couple, a title.
fn owner_subject(conn: &Connection, owner: MediaOwner) -> AppResult<String> {
    ensure_owner(conn, owner)?;
    Ok(match owner {
        MediaOwner::Person(id) => main_name(conn, id)?.short(),
        MediaOwner::Family(id) => family_subject(conn, partners(conn, id)?)?,
        MediaOwner::Event(id) => {
            let (person, family): (Option<i64>, Option<i64>) = conn.query_row(
                "SELECT person_id, family_id FROM event WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            match (person, family) {
                (Some(person), _) => main_name(conn, person)?.short(),
                (None, Some(family)) => family_subject(conn, partners(conn, family)?)?,
                (None, None) => String::new(),
            }
        }
        MediaOwner::Source(id) => {
            conn.query_row("SELECT title FROM source WHERE id = ?1", [id], |row| {
                row.get(0)
            })?
        }
        MediaOwner::Place(id) => {
            conn.query_row("SELECT name FROM place WHERE id = ?1", [id], |row| {
                row.get(0)
            })?
        }
    })
}

fn partners(conn: &Connection, family: i64) -> AppResult<[Option<i64>; 2]> {
    Ok(conn.query_row(
        "SELECT partner1_id, partner2_id FROM family WHERE id = ?1",
        [family],
        |row| Ok([row.get(0)?, row.get(1)?]),
    )?)
}

/// Describes records for the media form.
fn describe_links(conn: &Connection, owners: &[MediaOwner]) -> AppResult<Vec<LinkInfo>> {
    let place_names = if owners.iter().any(|o| matches!(o, MediaOwner::Place(_))) {
        place_titles(conn)?
    } else {
        Default::default()
    };
    let couple = |info: &mut LinkInfo, family: i64| -> AppResult<()> {
        let partners: Vec<i64> = partners(conn, family)?.into_iter().flatten().collect();
        info.person_id = partners.first().copied();
        info.names = partners
            .into_iter()
            .map(|partner| main_name(conn, partner))
            .collect::<AppResult<_>>()?;
        Ok(())
    };
    owners
        .iter()
        .map(|&owner| {
            let mut info = LinkInfo {
                owner,
                person_id: None,
                names: Vec::new(),
                event_kind: None,
                event_custom_kind: String::new(),
                event_both_rites: false,
                event_date: None,
                title: String::new(),
            };
            match owner {
                MediaOwner::Person(id) => {
                    info.person_id = Some(id);
                    info.names = vec![main_name(conn, id)?];
                }
                MediaOwner::Family(id) => couple(&mut info, id)?,
                MediaOwner::Event(id) => {
                    let (person, family, kind, custom_kind, date, both_rites) = conn.query_row(
                        "SELECT person_id, family_id, kind, custom_kind, date, both_rites FROM event
                         WHERE id = ?1",
                        [id],
                        |row| {
                            Ok((
                                row.get::<_, Option<i64>>(0)?,
                                row.get::<_, Option<i64>>(1)?,
                                row.get::<_, String>(2)?,
                                row.get::<_, String>(3)?,
                                row.get::<_, Option<String>>(4)?,
row.get::<_, bool>(5)?,
                            ))
                        },
                    )?;
                    info.event_kind = Some(EventKind::parse(&kind)?);
                    info.event_custom_kind = custom_kind;
                    info.event_both_rites = both_rites;
                    info.event_date = date_from_column(date)?;
                    match (person, family) {
                        (Some(person), _) => {
                            info.person_id = Some(person);
                            info.names = vec![main_name(conn, person)?];
                        }
                        (None, Some(family)) => couple(&mut info, family)?,
                        (None, None) => {}
                    }
                }
                MediaOwner::Source(id) => {
                    info.title =
                        conn.query_row("SELECT title FROM source WHERE id = ?1", [id], |row| {
                            row.get(0)
                        })?;
                }
                MediaOwner::Place(id) => {
                    info.title = place_names.get(&id).cloned().unwrap_or_default();
                }
            }
            Ok(info)
        })
        .collect()
}

fn missing(what: &str, id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("{what} {id} does not exist"),
    )
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, year};
    use crate::tree::events::EventData;
    use crate::tree::families::{ChildRelation, NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::places::PlaceKind;
    use crate::tree::places::tests::place;
    use crate::tree::sources::SourceData;
    use image::{ImageFormat, Rgba, RgbaImage};
    use tempfile::TempDir;

    fn count(tree: &TreeFile, table: &str) -> i64 {
        tree.conn
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    /// Writes a picture of the given size (a colour gradient) and returns its path.
    fn picture_file(dir: &Path, name: &str, width: u32, height: u32) -> PathBuf {
        let image = RgbaImage::from_fn(width, height, |x, y| {
            Rgba([(x % 256) as u8, (y % 256) as u8, 128, 255])
        });
        let path = dir.join(name);
        let format = ImageFormat::from_path(&path).unwrap();
        DynamicImage::ImageRgba8(image)
            .to_rgb8()
            .save_with_format(&path, format)
            .unwrap();
        path
    }

    /// Bytes that differ from file to file (`seed`) and do not compress.
    fn noise(len: usize, seed: u32) -> Vec<u8> {
        let mut state = seed.wrapping_mul(2_654_435_761).wrapping_add(1);
        (0..len)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                state as u8
            })
            .collect()
    }

    fn data_file(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    /// Stores files and adds them as media items in one step.
    fn add(tree: &mut TreeFile, paths: &[&Path], owner: Option<MediaOwner>) -> Vec<i64> {
        let files = paths
            .iter()
            .map(|path| {
                let facts = inspect_file(path).unwrap();
                StoredFile {
                    file_id: tree.store_file(path, &facts).unwrap(),
                    file_name: file_name_of(path),
                    kind: facts.kind,
                }
            })
            .collect();
        tree.create_media(files, owner).unwrap()
    }

    fn data(media: &Media) -> MediaData {
        media.data.clone()
    }

    fn birth() -> EventData {
        EventData {
            date: Some(date(DateKind::Plain, year(1890))),
            ..EventData::new(EventKind::Birth)
        }
    }

    fn source(title: &str) -> SourceData {
        SourceData {
            title: title.into(),
            author: String::new(),
            publication: String::new(),
            repository: None,
            note: String::new(),
        }
    }

    fn links(tree: &TreeFile, media: i64) -> Vec<MediaOwner> {
        tree.get_media(media).unwrap().data.links
    }

    #[test]
    fn a_picture_gets_a_thumbnail_and_becomes_a_media_item() {
        let (dir, mut tree) = new_tree();
        let path = picture_file(dir.path(), "сватба.png", 800, 600);

        let facts = inspect_file(&path).unwrap();
        assert_eq!(facts.mime, "image/png");
        assert_eq!(facts.kind, MediaKind::Photo);
        let picture = facts.picture.as_ref().unwrap();
        assert_eq!((picture.width, picture.height), (800, 600));

        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!("one media item expected");
        };
        let list = tree.list_media().unwrap();
        assert_eq!(list.len(), 1);
        let summary = &list[0];
        assert_eq!(summary.id, id);
        assert_eq!(summary.kind, MediaKind::Photo);
        assert_eq!(summary.file_name, "сватба.png");
        assert!(summary.thumbnail);
        assert_eq!(summary.link_count, 0);
        assert_eq!(summary.key.len(), 64);

        let media = tree.get_media(id).unwrap();
        assert_eq!(media.file.width, Some(800));
        assert!(media.file.viewable);
        assert_eq!(media.file.size, fs::metadata(&path).unwrap().len() as i64);

        let file = tree.file_by_key(&summary.key).unwrap().unwrap();
        let thumbnail =
            image::load_from_memory(&tree.thumbnail(file.id).unwrap().unwrap()).unwrap();
        assert_eq!((thumbnail.width(), thumbnail.height()), (400, 300));
        assert_eq!(tree.read_file(file.id).unwrap(), fs::read(&path).unwrap());
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddMedia, "сватба.png"))
        );
    }

    #[test]
    fn transparent_parts_of_a_thumbnail_are_white() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("logo.png");
        RgbaImage::from_pixel(10, 10, Rgba([0, 0, 0, 0]))
            .save(&path)
            .unwrap();
        let picture = inspect_file(&path).unwrap().picture.unwrap();
        let thumbnail = image::load_from_memory(&picture.thumbnail)
            .unwrap()
            .to_rgb8();
        let pixel = thumbnail.get_pixel(5, 5).0;
        assert!(pixel.iter().all(|&channel| channel > 245), "{pixel:?}");
    }

    #[test]
    fn other_files_have_no_thumbnail_and_a_kind_from_their_extension() {
        let dir = TempDir::new().unwrap();
        let pdf = data_file(dir.path(), "акт.PDF", b"%PDF-1.4 not really");
        let facts = inspect_file(&pdf).unwrap();
        assert_eq!(facts.mime, "application/pdf");
        assert_eq!(facts.kind, MediaKind::Document);
        assert!(facts.picture.is_none());

        let heic = data_file(dir.path(), "IMG_1.heic", b"not decodable");
        let facts = inspect_file(&heic).unwrap();
        assert_eq!(facts.kind, MediaKind::Photo);
        assert!(facts.picture.is_none());

        assert_eq!(kind_for(mime_for_extension("mp3")), MediaKind::Audio);
        assert_eq!(kind_for(mime_for_extension("mov")), MediaKind::Video);
        assert_eq!(kind_for(mime_for_extension("docx")), MediaKind::Document);
        assert_eq!(kind_for(mime_for_extension("xyz")), MediaKind::Other);
    }

    #[test]
    fn a_picture_named_wrongly_is_recognised_by_its_contents() {
        let dir = TempDir::new().unwrap();
        let png = picture_file(dir.path(), "real.png", 20, 10);
        let renamed = dir.path().join("scan.dat");
        fs::rename(&png, &renamed).unwrap();
        let facts = inspect_file(&renamed).unwrap();
        assert_eq!(facts.mime, "image/png");
        assert!(facts.picture.is_some());
    }

    #[test]
    fn the_same_contents_are_stored_once() {
        let (dir, mut tree) = new_tree();
        let first = picture_file(dir.path(), "a.jpg", 50, 40);
        let second = dir.path().join("copy of a.jpg");
        fs::copy(&first, &second).unwrap();

        let ids = add(&mut tree, &[&first, &second], None);
        assert_eq!(ids.len(), 2);
        assert_eq!(count(&tree, "media"), 2);
        assert_eq!(count(&tree, "media_file"), 1);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddMediaFiles, "2"))
        );
    }

    #[test]
    fn a_large_file_is_stored_in_parts_and_read_back_exactly() {
        let (dir, mut tree) = new_tree();
        let bytes = noise(CHUNK_BYTES * 2 + 12_345, 1);
        let path = data_file(dir.path(), "запис.wav", &bytes);
        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!()
        };
        assert_eq!(count(&tree, "media_chunk"), 3);
        let key = tree.get_media(id).unwrap().file.key;
        let file = tree.file_by_key(&key).unwrap().unwrap();
        assert_eq!(tree.read_file(file.id).unwrap(), bytes);
        assert_eq!(tree.get_media(id).unwrap().data.kind, MediaKind::Audio);
    }

    #[test]
    fn a_file_that_changed_after_it_was_read_is_not_stored() {
        let (dir, mut tree) = new_tree();
        let path = data_file(dir.path(), "a.txt", b"first");
        let facts = inspect_file(&path).unwrap();
        fs::write(&path, b"second").unwrap();
        let error = tree.store_file(&path, &facts).unwrap_err();
        assert_eq!(error.code, ErrorCode::Io);
        assert_eq!(count(&tree, "media_file"), 0);
        assert_eq!(count(&tree, "media_chunk"), 0);
    }

    #[test]
    fn create_media_refuses_unknown_files_and_records() {
        let (_dir, mut tree) = new_tree();
        let file = StoredFile {
            file_id: 99,
            file_name: "x.jpg".into(),
            kind: MediaKind::Photo,
        };
        let error = tree.create_media(vec![file], None).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);
        assert!(tree.create_media(Vec::new(), None).unwrap().is_empty());
        assert_eq!(tree.history_state().undo, None);
    }

    #[test]
    fn files_added_to_a_record_are_connected_with_it() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let path = picture_file(dir.path(), "a.png", 30, 30);
        let [id] = add(&mut tree, &[&path], Some(MediaOwner::Person(ivan)))[..] else {
            panic!()
        };
        assert_eq!(links(&tree, id), vec![MediaOwner::Person(ivan)]);
        let media = tree.owner_media(&[MediaOwner::Person(ivan)]).unwrap();
        assert_eq!(media[0].iter().map(|m| m.id).collect::<Vec<_>>(), vec![id]);
        assert_eq!(media[0][0].link_count, 1);

        tree.undo().unwrap();
        assert_eq!(count(&tree, "media"), 0);
        assert_eq!(count(&tree, "media_link"), 0);
        // The file stays until the tree is closed, so redo works.
        tree.redo().unwrap();
        assert_eq!(links(&tree, id), vec![MediaOwner::Person(ivan)]);
    }

    #[test]
    fn link_and_unlink_are_steps_of_the_history() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let paths = [
            picture_file(dir.path(), "a.png", 10, 10),
            picture_file(dir.path(), "b.png", 12, 10),
        ];
        let ids = add(&mut tree, &[&paths[0], &paths[1]], None);
        let owner = MediaOwner::Person(ivan);

        tree.link_media(&ids, owner).unwrap();
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::LinkMedia, "Иван Петров"))
        );
        // Linking again changes nothing and adds no step.
        tree.link_media(&ids, owner).unwrap();
        assert_eq!(count(&tree, "media_link"), 2);

        tree.unlink_media(ids[0], owner).unwrap();
        assert_eq!(links(&tree, ids[0]), vec![]);
        assert_eq!(count(&tree, "media"), 2, "the media item stays");
        let error = tree.unlink_media(ids[0], owner).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);

        tree.undo().unwrap();
        assert_eq!(links(&tree, ids[0]), vec![owner]);
        tree.undo().unwrap();
        assert_eq!(count(&tree, "media_link"), 0);

        let error = tree.link_media(&ids, MediaOwner::Source(5)).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);
    }

    #[test]
    fn media_of_a_record_come_by_date() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let owner = MediaOwner::Person(ivan);
        let paths: Vec<PathBuf> = (0..3)
            .map(|i| picture_file(dir.path(), &format!("{i}.png"), 10 + i, 10))
            .collect();
        let ids = add(&mut tree, &[&paths[0], &paths[1], &paths[2]], Some(owner));
        for (id, when) in [(ids[1], 1950), (ids[2], 1920)] {
            let mut changed = data(&tree.get_media(id).unwrap());
            changed.date = Some(date(DateKind::Plain, year(when)));
            tree.update_media(id, changed).unwrap();
        }
        let order: Vec<i64> = tree.owner_media(&[owner]).unwrap()[0]
            .iter()
            .map(|m| m.id)
            .collect();
        assert_eq!(order, vec![ids[2], ids[1], ids[0]]);
    }

    #[test]
    fn the_media_form_saves_fields_and_links() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let source = tree.create_source(source("Църковен регистър")).unwrap();
        let path = picture_file(dir.path(), "a.png", 10, 10);
        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!()
        };

        let mut form = data(&tree.get_media(id).unwrap());
        form.kind = MediaKind::Document;
        form.title = "  Кръщелно свидетелство ".into();
        form.date = Some(date(DateKind::Plain, year(1890)));
        form.place = Some(PlaceRef::New("с. Баня, България".into()));
        form.description = "Оригинал".into();
        form.note = "<p>бележка</p>".into();
        form.links = vec![
            MediaOwner::Person(ivan),
            MediaOwner::Source(source),
            MediaOwner::Person(ivan),
        ];
        tree.update_media(id, form).unwrap();

        let media = tree.get_media(id).unwrap();
        assert_eq!(media.data.kind, MediaKind::Document);
        assert_eq!(media.data.title, "Кръщелно свидетелство");
        assert!(matches!(media.data.place, Some(PlaceRef::Id(_))));
        assert_eq!(
            media.data.links,
            vec![MediaOwner::Person(ivan), MediaOwner::Source(source)]
        );
        assert_eq!(media.link_info[0].person_id, Some(ivan));
        assert_eq!(media.link_info[0].names[0].given, "Иван");
        assert_eq!(media.link_info[1].title, "Църковен регистър");
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::EditMedia, "Кръщелно свидетелство"))
        );

        let mut form = data(&media);
        form.links = vec![MediaOwner::Source(source)];
        tree.update_media(id, form).unwrap();
        assert_eq!(links(&tree, id), vec![MediaOwner::Source(source)]);

        tree.undo().unwrap();
        tree.undo().unwrap();
        let media = tree.get_media(id).unwrap();
        assert_eq!(media.data.title, "");
        assert!(media.data.links.is_empty());
        assert_eq!(count(&tree, "place"), 0, "the new places are undone too");
    }

    #[test]
    fn people_are_marked_on_a_photo_through_their_links() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let maria = tree.create_person(person("Мария", "Петрова")).unwrap();
        let path = picture_file(dir.path(), "group.png", 40, 20);
        let [id] = add(&mut tree, &[&path], Some(MediaOwner::Person(ivan)))[..] else {
            panic!()
        };
        let face = |x: u32| Crop {
            x,
            y: 1000,
            width: 2000,
            height: 3000,
        };

        // Marking Мария links her too; a second tag of a person replaces the first.
        let mut form = data(&tree.get_media(id).unwrap());
        form.tags = vec![
            PhotoTag {
                person_id: ivan,
                area: face(500),
            },
            PhotoTag {
                person_id: maria,
                area: face(100),
            },
            PhotoTag {
                person_id: maria,
                area: face(6000),
            },
        ];
        tree.update_media(id, form).unwrap();
        let media = tree.get_media(id).unwrap();
        assert_eq!(
            media.data.links,
            vec![MediaOwner::Person(ivan), MediaOwner::Person(maria)]
        );
        assert_eq!(
            media.data.tags,
            vec![
                PhotoTag {
                    person_id: ivan,
                    area: face(500)
                },
                PhotoTag {
                    person_id: maria,
                    area: face(6000)
                },
            ]
        );
        // The person's media row knows where they are.
        let rows = tree.owner_media(&[MediaOwner::Person(maria)]).unwrap();
        assert_eq!(rows[0][0].tag, Some(face(6000)));
        assert_eq!(tree.list_media().unwrap()[0].tag, None);

        // Taking off the tag keeps the link; taking off the link takes the tag.
        let mut form = data(&media);
        form.tags.retain(|tag| tag.person_id != ivan);
        tree.update_media(id, form).unwrap();
        let media = tree.get_media(id).unwrap();
        assert_eq!(media.data.links.len(), 2);
        assert_eq!(media.data.tags.len(), 1);
        tree.unlink_media(id, MediaOwner::Person(maria)).unwrap();
        assert!(tree.get_media(id).unwrap().data.tags.is_empty());

        tree.undo().unwrap();
        tree.undo().unwrap();
        assert_eq!(tree.get_media(id).unwrap().data.tags.len(), 2);

        // A rectangle outside the picture is refused.
        let mut form = data(&tree.get_media(id).unwrap());
        form.tags[0].area = Crop {
            x: 9000,
            y: 0,
            width: 2000,
            height: 100,
        };
        assert_eq!(
            tree.update_media(id, form).unwrap_err().code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn a_place_used_by_media_cannot_be_deleted() {
        let (dir, mut tree) = new_tree();
        let bania = tree
            .create_place(place("Баня", PlaceKind::Village, None))
            .unwrap();
        let path = picture_file(dir.path(), "a.png", 10, 10);
        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!()
        };
        let mut form = data(&tree.get_media(id).unwrap());
        form.place = Some(PlaceRef::Id(bania));
        tree.update_media(id, form).unwrap();

        let error = tree.delete_place(bania).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordInUse);
    }

    #[test]
    fn deleting_a_media_item_takes_it_off_everything_and_can_be_undone() {
        let (dir, mut tree) = new_tree();
        let mut ivan_data = person("Иван", "Петров");
        ivan_data.events.push(birth());
        let ivan = tree.create_person(ivan_data).unwrap();
        let event = tree.get_person(ivan).unwrap().data.events[0].id.unwrap();
        let path = picture_file(dir.path(), "a.png", 100, 100);
        let [id] = add(&mut tree, &[&path], Some(MediaOwner::Event(event)))[..] else {
            panic!()
        };
        tree.set_profile_photo(
            ivan,
            Some(PhotoChoice {
                media_id: id,
                crop: Crop::FULL,
            }),
        )
        .unwrap();
        assert_eq!(count(&tree, "media_link"), 2);

        tree.delete_media(id).unwrap();
        assert_eq!(count(&tree, "media"), 0);
        assert_eq!(count(&tree, "media_link"), 0);
        assert_eq!(tree.get_person(ivan).unwrap().photo, None);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::DeleteMedia, "a.png"))
        );

        tree.undo().unwrap();
        assert_eq!(
            links(&tree, id),
            vec![MediaOwner::Event(event), MediaOwner::Person(ivan)]
        );
        assert_eq!(tree.get_person(ivan).unwrap().photo.unwrap().media_id, id);

        tree.redo().unwrap();
        assert_eq!(count(&tree, "media"), 0);
    }

    #[test]
    fn deleted_files_leave_the_tree_when_it_closes() {
        let (dir, mut tree) = new_tree();
        let big = data_file(dir.path(), "video.mp4", &noise(3 * CHUNK_BYTES, 2));
        let kept = data_file(dir.path(), "note.txt", b"kept");
        let stored_only = data_file(dir.path(), "never added.txt", b"stored only");
        let [big_id, _] = add(&mut tree, &[&big, &kept], None)[..] else {
            panic!()
        };
        let facts = inspect_file(&stored_only).unwrap();
        tree.store_file(&stored_only, &facts).unwrap();
        tree.delete_media(big_id).unwrap();
        let path = tree.path().to_path_buf();
        tree.close().unwrap();
        let size_before = fs::metadata(&path).unwrap().len();
        assert!(
            size_before < CHUNK_BYTES as u64,
            "the file shrank: {size_before}"
        );

        let tree = TreeFile::open(&path).unwrap();
        assert_eq!(count(&tree, "media"), 1);
        assert_eq!(count(&tree, "media_file"), 1);
        assert_eq!(count(&tree, "media_chunk"), 1);
        let only = &tree.list_media().unwrap()[0];
        let file = tree.file_by_key(&only.key).unwrap().unwrap();
        assert_eq!(tree.read_file(file.id).unwrap(), b"kept");
        tree.close().unwrap();
    }

    #[test]
    fn new_trees_can_shrink_and_old_ones_are_converted() {
        let (dir, tree) = new_tree();
        let auto_vacuum: i64 = tree
            .conn
            .pragma_query_value(None, "auto_vacuum", |r| r.get(0))
            .unwrap();
        assert_eq!(auto_vacuum, 2, "INCREMENTAL");

        // A copy keeps the setting.
        let copy = dir.path().join("copy.dzhins");
        tree.copy_to(&copy).unwrap();
        tree.close().unwrap();
        let conn = Connection::open(&copy).unwrap();
        let copied: i64 = conn
            .pragma_query_value(None, "auto_vacuum", |r| r.get(0))
            .unwrap();
        assert_eq!(copied, 2);
        // An old tree without the setting is converted when it is opened.
        conn.execute_batch("PRAGMA auto_vacuum = NONE; VACUUM;")
            .unwrap();
        conn.close().unwrap();
        let reopened = TreeFile::open(&copy).unwrap();
        let converted: i64 = reopened
            .conn
            .pragma_query_value(None, "auto_vacuum", |r| r.get(0))
            .unwrap();
        assert_eq!(converted, 2);
        reopened.close().unwrap();
    }

    #[test]
    fn deleting_records_takes_their_media_off() {
        let (dir, mut tree) = new_tree();
        let mut ivan_data = person("Иван", "Петров");
        ivan_data.events.push(birth());
        let ivan = tree.create_person(ivan_data).unwrap();
        let maria = tree
            .add_relative(
                ivan,
                NewRelative {
                    kind: RelativeKind::Partner,
                    person: RelativeRef::New(Box::new(person("Мария", "Петрова"))),
                    family_id: None,
                    relation: ChildRelation::Biological,
                },
            )
            .unwrap();
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let event = tree.get_person(ivan).unwrap().data.events[0].id.unwrap();
        let source = tree.create_source(source("Регистър")).unwrap();
        let bania = tree
            .create_place(place("Баня", PlaceKind::Village, None))
            .unwrap();
        let path = picture_file(dir.path(), "group.png", 20, 20);
        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!()
        };
        let owners = [
            MediaOwner::Person(maria),
            MediaOwner::Family(family),
            MediaOwner::Event(event),
            MediaOwner::Source(source),
            MediaOwner::Place(bania),
        ];
        for owner in owners {
            tree.link_media(&[id], owner).unwrap();
        }

        // An event taken out of the form.
        let mut form = tree.get_person(ivan).unwrap().data;
        form.events.clear();
        tree.update_person(ivan, form).unwrap();
        tree.delete_source(source).unwrap();
        tree.delete_place(bania).unwrap();
        tree.delete_family(family).unwrap();
        tree.delete_person(maria).unwrap();
        assert!(links(&tree, id).is_empty());
        assert_eq!(count(&tree, "media"), 1, "the media item stays");

        for _ in 0..5 {
            tree.undo().unwrap();
        }
        let mut restored = links(&tree, id);
        restored.sort_by_key(|owner| format!("{owner:?}"));
        let mut expected = owners.to_vec();
        expected.sort_by_key(|owner| format!("{owner:?}"));
        assert_eq!(restored, expected);
    }

    #[test]
    fn profile_photo() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let photo = picture_file(dir.path(), "portrait.jpg", 300, 400);
        let pdf = data_file(dir.path(), "a.pdf", b"%PDF-1.4");
        let [photo_id, pdf_id] = add(&mut tree, &[&photo, &pdf], None)[..] else {
            panic!()
        };
        let crop = Crop {
            x: 0,
            y: 1250,
            width: 10_000,
            height: 7500,
        };

        // Not connected with Иван yet: setting it connects it.
        tree.set_profile_photo(
            ivan,
            Some(PhotoChoice {
                media_id: photo_id,
                crop,
            }),
        )
        .unwrap();
        let person = tree.get_person(ivan).unwrap();
        let set = person.photo.unwrap();
        assert_eq!((set.media_id, set.crop), (photo_id, crop));
        assert_eq!(set.key, tree.get_media(photo_id).unwrap().file.key);
        assert_eq!(links(&tree, photo_id), vec![MediaOwner::Person(ivan)]);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::EditPhoto, "Иван Петров"))
        );

        // Only pictures, only crops inside the picture.
        let error = tree
            .set_profile_photo(
                ivan,
                Some(PhotoChoice {
                    media_id: pdf_id,
                    crop: Crop::FULL,
                }),
            )
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
        let outside = Crop {
            x: 5000,
            ..Crop::FULL
        };
        let error = tree
            .set_profile_photo(
                ivan,
                Some(PhotoChoice {
                    media_id: photo_id,
                    crop: outside,
                }),
            )
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);

        // Saving the person form keeps the photo.
        let form = tree.get_person(ivan).unwrap().data;
        tree.update_person(ivan, form).unwrap();
        assert!(tree.get_person(ivan).unwrap().photo.is_some());

        // Taking the picture off Иван removes the profile photo too.
        tree.unlink_media(photo_id, MediaOwner::Person(ivan))
            .unwrap();
        assert_eq!(tree.get_person(ivan).unwrap().photo, None);
        tree.undo().unwrap();
        assert!(tree.get_person(ivan).unwrap().photo.is_some());

        tree.set_profile_photo(ivan, None).unwrap();
        assert_eq!(tree.get_person(ivan).unwrap().photo, None);
        assert_eq!(links(&tree, photo_id), vec![MediaOwner::Person(ivan)]);
    }

    #[test]
    fn avatars_are_square_and_kept_while_used() {
        let (dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let path = picture_file(dir.path(), "a.png", 800, 600);
        let crop = Crop {
            x: 1000,
            y: 0,
            width: 7500,
            height: 10_000,
        };
        let avatar = make_avatar(&fs::read(&path).unwrap(), crop).unwrap();
        let decoded = image::load_from_memory(&avatar).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (256, 256));

        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!()
        };
        tree.set_profile_photo(ivan, Some(PhotoChoice { media_id: id, crop }))
            .unwrap();
        let key = tree.get_media(id).unwrap().file.key;
        let file = tree.file_by_key(&key).unwrap().unwrap();
        tree.cache_avatar(file.id, crop, &avatar).unwrap();
        tree.cache_avatar(file.id, Crop::FULL, &avatar).unwrap();
        assert_eq!(tree.cached_avatar(file.id, crop).unwrap(), Some(avatar));

        let path = tree.path().to_path_buf();
        tree.close().unwrap();
        let tree = TreeFile::open(&path).unwrap();
        // The crop in use stays, the other one is gone.
        assert!(tree.cached_avatar(file.id, crop).unwrap().is_some());
        assert!(tree.cached_avatar(file.id, Crop::FULL).unwrap().is_none());
        tree.close().unwrap();
    }

    #[test]
    fn crops_as_text() {
        let crop = Crop {
            x: 1,
            y: 2,
            width: 300,
            height: 400,
        };
        assert_eq!(crop.as_text(), "1,2,300,400");
        assert_eq!(Crop::parse("1,2,300,400").unwrap(), crop);
        for bad in ["", "1,2,3", "a,b,c,d", "0,0,0,10", "9000,0,2000,100"] {
            assert!(Crop::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn previews_are_jpegs_no_larger_than_the_limit() {
        let dir = TempDir::new().unwrap();
        let tiff = picture_file(dir.path(), "scan.tiff", 3000, 1000);
        let bytes = fs::read(&tiff).unwrap();
        let preview = image::load_from_memory(&make_preview(&bytes).unwrap()).unwrap();
        assert_eq!(preview.width(), PREVIEW_PIXELS);
        assert!(!is_viewable_as_is("image/tiff"));
        assert!(is_viewable_as_is("image/jpeg"));
    }

    #[test]
    fn link_targets_are_the_person_their_events_and_couples() {
        let (_dir, mut tree) = new_tree();
        let mut ivan_data = person("Иван", "Петров");
        ivan_data.events.push(birth());
        let ivan = tree.create_person(ivan_data).unwrap();
        tree.add_relative(
            ivan,
            NewRelative {
                kind: RelativeKind::Partner,
                person: RelativeRef::New(Box::new(person("Мария", "Петрова"))),
                family_id: None,
                relation: ChildRelation::Biological,
            },
        )
        .unwrap();
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let mut couple = tree.get_family(family).unwrap().data;
        couple.events.push(EventData {
            kind: EventKind::ChurchMarriage,
            ..birth()
        });
        tree.update_family(family, couple).unwrap();
        let event = tree.get_person(ivan).unwrap().data.events[0].id.unwrap();
        let wedding = tree.get_family(family).unwrap().data.events[0].id.unwrap();

        let targets = tree.link_targets(ivan).unwrap();
        let owners: Vec<MediaOwner> = targets.iter().map(|target| target.owner).collect();
        assert_eq!(
            owners,
            vec![
                MediaOwner::Person(ivan),
                MediaOwner::Event(event),
                MediaOwner::Family(family),
                MediaOwner::Event(wedding),
            ]
        );
        assert_eq!(targets[3].event_kind, Some(EventKind::ChurchMarriage));
        assert_eq!(targets[3].names.len(), 2);
        assert_eq!(targets[3].person_id, Some(ivan));
    }

    #[test]
    fn temporary_copies_go_away_when_the_tree_closes() {
        let (dir, mut tree) = new_tree();
        let path = data_file(dir.path(), "plain.txt", b"contents");
        let facts = inspect_file(&path).unwrap();
        let file_id = tree.store_file(&path, &facts).unwrap();
        // A name from an imported file may be one Windows does not accept.
        let file = StoredFile {
            file_id,
            file_name: "a:b.txt".into(),
            kind: MediaKind::Document,
        };
        let id = tree.create_media(vec![file], None).unwrap()[0];
        let copy = tree.temp_copy(id).unwrap();
        assert_eq!(fs::read(&copy).unwrap(), b"contents");
        assert_eq!(copy.file_name().unwrap(), "a_b.txt");
        assert_eq!(tree.temp_copy(id).unwrap(), copy, "made once");
        tree.close().unwrap();
        assert!(!copy.exists());
    }

    fn add_named(tree: &mut TreeFile, dir: &Path, name: &str) -> i64 {
        let path = data_file(dir, "source.bin", b"@echo off");
        let facts = inspect_file(&path).unwrap();
        let file = StoredFile {
            file_id: tree.store_file(&path, &facts).unwrap(),
            // As an imported or shared tree may name it.
            file_name: name.into(),
            kind: facts.kind,
        };
        tree.create_media(vec![file], None).unwrap()[0]
    }

    #[test]
    fn only_safe_types_are_openable() {
        for name in [
            "a.jpg",
            "a.JPEG",
            "a.pdf",
            "a.Mp4",
            "a.docx",
            "a.ods",
            "a.exe.txt",
            ".png",
        ] {
            assert!(is_openable(name), "{name}");
        }
        for name in [
            "a.exe",
            "a.EXE",
            "a.jpg.exe",
            "a.bat",
            "a.cmd",
            "a.lnk",
            "a.hta",
            "a.js",
            "a.vbs",
            "a.ps1",
            "a.scr",
            "a.msi",
            "a.url",
            "a.html",
            "a.svg",
            "a.docm",
            "a.zip",
            "jpg",
            "a",
            "a.",
            "a.jpg ",
            "a.jpg\u{a0}",
            "a.ex\u{435}",
            "",
        ] {
            assert!(!is_openable(name), "{name}");
        }
    }

    #[test]
    fn a_program_in_a_tree_gets_no_copy_to_open() {
        let (dir, mut tree) = new_tree();
        let long = format!("{}.jpg.exe", "a".repeat(MAX_FILE_NAME_CHARS - 8));
        for name in [
            "run.bat",
            "снимка.jpg.exe",
            "RUN.EXE",
            "run.exe. . ",
            "run.bat\u{a0}",
            "snimka.jpg/run.cmd",
            "snimka.jpg:run.js",
            "run",
            "...",
            &long,
        ] {
            let id = add_named(&mut tree, dir.path(), name);
            let error = tree.temp_copy(id).unwrap_err();
            assert_eq!(error.code, ErrorCode::BlockedType, "{name:?}");
        }
        assert_eq!(tree.temp_folder, None, "nothing was written");
    }

    #[test]
    fn the_name_that_is_written_decides() {
        let (dir, mut tree) = new_tree();
        for name in ["photo.jpg. ", r"C:\x\run.exe\photo.jpg"] {
            let id = add_named(&mut tree, dir.path(), name);
            let copy = tree.temp_copy(id).unwrap();
            assert_eq!(copy.extension().unwrap(), "jpg", "{name:?}");
        }
    }

    #[test]
    fn a_cut_name_is_checked_after_the_cut() {
        // Longer than a tree of ours holds, but another one may.
        let start = "a".repeat(MAX_FILE_NAME_CHARS - 4);
        assert!(is_openable(&safe_file_name(&format!("{start}.jpg.exe"), 1)));
        assert!(!is_openable(&safe_file_name(
            &format!("{start}.exe.jpg"),
            1
        )));
    }

    #[cfg(windows)]
    #[test]
    fn temporary_copies_are_marked_as_from_the_internet() {
        let (dir, mut tree) = new_tree();
        let id = add_named(&mut tree, dir.path(), "note.txt");
        assert_marked(&tree.temp_copy(id).unwrap());
    }

    #[cfg(windows)]
    fn assert_marked(path: &Path) {
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        assert_eq!(
            fs::read_to_string(stream).unwrap(),
            "[ZoneTransfer]\r\nZoneId=3\r\n",
            "{}",
            path.display()
        );
    }

    #[cfg(windows)]
    #[test]
    fn saved_files_are_marked_as_from_the_internet() {
        let (dir, mut tree) = new_tree();
        let id = add_named(&mut tree, dir.path(), "note.txt");
        let out = dir.path().join("saved.txt");
        // Once as a new file, once over a file without the mark.
        tree.save_media(id, &out).unwrap();
        assert_marked(&out);
        fs::remove_file(&out).unwrap();
        fs::write(&out, b"old").unwrap();
        tree.save_media(id, &out).unwrap();
        assert_marked(&out);
    }

    #[cfg(windows)]
    #[test]
    fn exported_files_are_marked_as_from_the_internet() {
        let (dir, mut tree) = new_tree();
        add_named(&mut tree, dir.path(), "note.txt");
        add_named(&mut tree, dir.path(), "run.bat");
        let out = dir.path().join("export");
        assert_eq!(tree.export_files(&out).unwrap(), 2);
        assert_marked(&out.join("note.txt"));
        assert_marked(&out.join("run.bat"));
    }

    #[test]
    fn any_type_can_be_saved_where_the_user_chooses() {
        let (dir, mut tree) = new_tree();
        let id = add_named(&mut tree, dir.path(), "run.bat");
        let out = dir.path().join("saved.bat");
        fs::write(&out, b"old").unwrap();
        tree.save_media(id, &out).unwrap();
        assert_eq!(fs::read(&out).unwrap(), b"@echo off");
        assert!(!dir.path().join("saved.bat.partial").exists());
        let code = |result: AppResult<()>| result.unwrap_err().code;
        assert_eq!(
            code(tree.save_media(id, Path::new("run.bat"))),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(tree.save_media(id + 1, &out)),
            ErrorCode::RecordNotFound
        );
    }

    #[test]
    fn export_writes_every_file_and_overwrites_nothing() {
        let (dir, mut tree) = new_tree();
        let sub = dir.path().join("in");
        fs::create_dir(&sub).unwrap();
        let a = data_file(&sub, "a.txt", b"one");
        let other = dir.path().join("other");
        fs::create_dir(&other).unwrap();
        let a2 = data_file(&other, "a.txt", b"two");
        add(&mut tree, &[&a, &a2], None);

        let out = dir.path().join("out");
        fs::create_dir(&out).unwrap();
        fs::write(out.join("a.txt"), b"already here").unwrap();
        assert_eq!(tree.export_files(&out).unwrap(), 2);
        assert_eq!(fs::read(out.join("a.txt")).unwrap(), b"already here");
        assert_eq!(fs::read(out.join("a (2).txt")).unwrap(), b"one");
        assert_eq!(fs::read(out.join("a (3).txt")).unwrap(), b"two");
    }

    #[test]
    fn a_damaged_media_file_does_not_keep_the_tree_from_opening() {
        let (dir, mut tree) = new_tree();
        let bytes = noise(CHUNK_BYTES / 2, 3);
        let path = data_file(dir.path(), "a.bin", &bytes);
        let [id] = add(&mut tree, &[&path], None)[..] else {
            panic!()
        };
        let key = tree.get_media(id).unwrap().file.key;
        let tree_path = tree.path().to_path_buf();
        tree.close().unwrap();

        // Break the chain of pages that holds the middle of the file.
        let mut file = fs::read(&tree_path).unwrap();
        let probe = &bytes[200_000..200_064];
        let at = file
            .windows(probe.len())
            .position(|window| window == probe)
            .unwrap();
        let page = at - at % 4096;
        file[page..page + 4].copy_from_slice(&[0xFF; 4]);
        fs::write(&tree_path, &file).unwrap();

        let tree = TreeFile::open(&tree_path).unwrap();
        assert_eq!(tree.list_media().unwrap().len(), 1);
        let stored = tree.file_by_key(&key).unwrap().unwrap();
        let error = tree.read_file(stored.id).unwrap_err();
        assert_eq!(error.code, ErrorCode::Corrupt, "{error}");
        tree.close().unwrap();
    }

    #[test]
    fn safe_file_names() {
        assert_eq!(safe_file_name("снимка.jpg", 1), "снимка.jpg");
        assert_eq!(safe_file_name(r"C:\x\y\a.jpg", 1), "a.jpg");
        assert_eq!(safe_file_name("a/b?.jpg", 1), "b_.jpg");
        assert_eq!(safe_file_name("con.txt", 1), "_con.txt");
        assert_eq!(safe_file_name("name. ", 1), "name");
        assert_eq!(safe_file_name("", 7), "file-7");
        assert_eq!(safe_file_name("...", 7), "file-7");
    }

    #[test]
    fn keys_are_hex_and_bad_keys_find_nothing() {
        let (_dir, tree) = new_tree();
        assert_eq!(file_key(&[0, 15, 255]), "000fff");
        assert_eq!(tree.file_by_key("nope").unwrap(), None);
        assert_eq!(tree.file_by_key(&"0".repeat(64)).unwrap(), None);
        assert_eq!(tree.file_by_key(&"я".repeat(32)).unwrap(), None);
    }
}

/// Run with `cargo test --release --lib timing -- --ignored --nocapture`.
#[cfg(test)]
mod timing {
    use super::*;
    use crate::tree::people::tests::new_tree;
    use std::time::Instant;

    #[test]
    #[ignore = "slow: measures opening a tree with 1.5 GB of media"]
    fn open_a_tree_with_500_photos() {
        let (dir, mut tree) = new_tree();
        let mut files = Vec::new();
        for i in 0..500_u32 {
            let path = dir.path().join(format!("{i}.jpg"));
            let mut bytes = vec![0x5A_u8; 3_000_000];
            bytes[..4].copy_from_slice(&i.to_le_bytes());
            fs::write(&path, &bytes).unwrap();
            let facts = inspect_file(&path).unwrap();
            let file_id = tree.store_file(&path, &facts).unwrap();
            fs::remove_file(&path).unwrap();
            files.push(StoredFile {
                file_id,
                file_name: format!("{i}.jpg"),
                kind: MediaKind::Photo,
            });
        }
        tree.create_media(files, None).unwrap();
        let path = tree.path().to_path_buf();
        tree.close().unwrap();
        println!("size {} MB", fs::metadata(&path).unwrap().len() >> 20);
        let start = Instant::now();
        let tree = TreeFile::open(&path).unwrap();
        let opened = start.elapsed();
        let list = tree.list_media().unwrap();
        println!(
            "open {opened:?}, list of {} {:?}",
            list.len(),
            start.elapsed() - opened
        );
        assert!(opened.as_millis() < 500);
        tree.close().unwrap();
    }
}
