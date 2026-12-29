//! The GEDCOM export (spec 8.2): the options, what they leave out, and the `.ged`,
//! `.zip` or `.gdz` written through a temporary file next to the target.

use super::write::{self, Version, WriteOptions};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::tree::TreeFile;
use crate::tree::branch::Kin;
use crate::tree::exchange::{TreeData, XCitation, XPerson, deceased_cutoff};
use crate::tree::families::ClanInherit;
use crate::tree::media::{mark_of_the_web, mime_for_extension, safe_file_name};
use crate::tree::people::NameFields;
use chrono::{Datelike, Timelike};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

/// The four formats of spec 8.2.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportFormat {
    /// `.ged`, GEDCOM 5.5.1, without the files.
    Gedcom551,
    /// `.zip` with a GEDCOM 5.5.1 `.ged` and the files in `media/`.
    Gedcom551Zip,
    /// `.ged`, GEDCOM 7.0, without the files.
    Gedcom7,
    /// `.gdz`: GEDCOM 7.0 and all the files.
    Gedzip,
}

impl ExportFormat {
    fn version(self) -> Version {
        match self {
            Self::Gedcom551 | Self::Gedcom551Zip => Version::V551,
            Self::Gedcom7 | Self::Gedzip => Version::V7,
        }
    }

    fn with_files(self) -> bool {
        matches!(self, Self::Gedcom551Zip | Self::Gedzip)
    }
}

/// What happens to the people who count as living (spec 8.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LivingPeople {
    /// Everything is exported.
    #[default]
    All,
    /// Names, sex and the links to couples.
    NamesOnly,
    /// "Жив човек", sex and the links to couples.
    Hidden,
}

fn yes() -> bool {
    true
}

/// Which people around the chosen one are exported (spec 8.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BranchKind {
    Ancestors,
    Descendants,
    Both,
}

/// Only a branch of the tree (spec 8.2).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    /// The person (database id) the branch grows from.
    pub person: i64,
    pub kind: BranchKind,
    /// How many generations up or down; none for all of them.
    #[serde(default)]
    pub generations: Option<u32>,
    /// With the partners of everyone in the branch.
    #[serde(default = "yes")]
    pub partners: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub format: ExportFormat,
    #[serde(default)]
    pub living: LivingPeople,
    #[serde(default = "yes")]
    pub notes: bool,
    #[serde(default = "yes")]
    pub sources: bool,
    #[serde(default = "yes")]
    pub media: bool,
    /// "bg" or "en": the language of the labels in the file.
    #[serde(default)]
    pub language: String,
    /// Only a branch; the whole tree without one.
    #[serde(default)]
    pub branch: Option<Branch>,
    /// Only these people (database ids, spec 4.4); not together with a branch.
    #[serde(default)]
    pub people: Option<Vec<i64>>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub people: usize,
    pub families: usize,
    pub sources: usize,
    pub repositories: usize,
    pub media: usize,
    /// Files put into the `.zip` or `.gdz`.
    pub files: usize,
    /// Living people exported with their names only or hidden.
    pub living_limited: usize,
}

/// Writes the open tree to `target`. An existing file is replaced only when the new one
/// is complete.
pub fn export(tree: &TreeFile, target: &Path, options: &ExportOptions) -> AppResult<ExportReport> {
    if options.branch.is_some() && options.people.is_some() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "either a branch or chosen people, not both",
        ));
    }
    let mut data = tree.read_data()?;
    if let Some(branch) = &options.branch {
        let root = tree.person_index(branch.person)?;
        let keep = branch_people(&data, root, branch);
        keep_people(&mut data, &keep);
    }
    if let Some(people) = &options.people {
        keep_people(&mut data, &tree.chosen_marks(people)?);
    }
    let bulgarian = options.language != "en";
    let living_limited = limit(&mut data, options, deceased_cutoff(), bulgarian);
    let names = file_names(&data);
    let version = options.format.version();
    let media_paths: Vec<String> = names
        .iter()
        .map(|name| match version {
            Version::V551 => format!("media/{name}"),
            Version::V7 => percent_encode(&format!("media/{name}")),
        })
        .collect();
    let target_name = target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ged_name = match options.format {
        ExportFormat::Gedzip => "gedcom.ged".to_string(),
        ExportFormat::Gedcom551Zip => format!(
            "{}.ged",
            target
                .file_stem()
                .map_or("gedcom".into(), |stem| stem.to_string_lossy())
        ),
        _ => target_name.clone(),
    };
    let now = chrono::Local::now();
    let text = write::write(
        &data,
        &WriteOptions {
            version,
            bulgarian,
            media_paths: &media_paths,
            file_name: &ged_name,
            now: (
                now.year(),
                now.month(),
                now.day(),
                now.hour(),
                now.minute(),
                now.second(),
            ),
        },
    );

    let temp = target.with_file_name(format!("{target_name}.part"));
    let written = write_package(tree, &temp, &text, &data, &names, options.format, &ged_name)
        .and_then(|files| {
            fs::rename(&temp, target)?;
            Ok(files)
        });
    let files = match written {
        Ok(files) => files,
        Err(error) => {
            let _ = fs::remove_file(&temp);
            return Err(error);
        }
    };
    Ok(ExportReport {
        people: data.people.len(),
        families: data.families.len(),
        sources: data.sources.len(),
        repositories: data.repositories.len(),
        media: data.media.len(),
        files,
        living_limited,
    })
}

fn write_package(
    tree: &TreeFile,
    path: &PathBuf,
    text: &str,
    data: &TreeData,
    names: &[String],
    format: ExportFormat,
    ged_name: &str,
) -> AppResult<usize> {
    let file = File::create(path)?;
    if !format.with_files() {
        let mut out = BufWriter::new(file);
        out.write_all(text.as_bytes())?;
        out.flush()?;
        return Ok(0);
    }
    // The files inside may come from anywhere; the mark stays when `path` is renamed.
    mark_of_the_web(path);
    let mut zip = zip::ZipWriter::new(BufWriter::new(file));
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file(ged_name, deflated).map_err(zip_error)?;
    zip.write_all(text.as_bytes())?;
    for (media, name) in data.media.iter().zip(names) {
        let size = tree.file_size(media.file_id)?;
        let extension = name
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_lowercase())
            .unwrap_or_default();
        let options = SimpleFileOptions::default()
            .compression_method(if is_compressed(mime_for_extension(&extension)) {
                CompressionMethod::Stored
            } else {
                CompressionMethod::Deflated
            })
            .large_file(size >= i64::from(u32::MAX));
        zip.start_file(format!("media/{name}"), options)
            .map_err(zip_error)?;
        tree.write_file(media.file_id, &mut zip)?;
    }
    let mut out = zip.finish().map_err(zip_error)?;
    out.flush()?;
    Ok(data.media.len())
}

fn zip_error(error: zip::result::ZipError) -> AppError {
    AppError::new(ErrorCode::Io, error.to_string())
}

/// Files that do not get smaller in a ZIP.
fn is_compressed(mime: &str) -> bool {
    mime.starts_with("audio/")
        || mime.starts_with("video/")
        || matches!(
            mime,
            "image/jpeg"
                | "image/png"
                | "image/gif"
                | "image/webp"
                | "image/heic"
                | "image/heif"
                | "image/avif"
        )
}

/// A unique name in `media/` for each media item (its own file, even when two items
/// share the stored file: the import keeps one item per path).
fn file_names(data: &TreeData) -> Vec<String> {
    let mut used = HashSet::new();
    data.media
        .iter()
        .enumerate()
        .map(|(index, media)| {
            let id = i64::try_from(index + 1).unwrap_or_default();
            let name = safe_file_name(&media.file_name, id);
            let (stem, extension) = match name.rfind('.') {
                Some(dot) if dot > 0 => (&name[..dot], &name[dot..]),
                _ => (name.as_str(), ""),
            };
            let mut candidate = name.clone();
            let mut number = 1;
            while !used.insert(candidate.to_lowercase()) {
                number += 1;
                candidate = format!("{stem} ({number}){extension}");
            }
            candidate
        })
        .collect()
}

/// A path as a URI reference (GEDCOM 7): "media/Баба 1.jpg" → "media/%D0%91…%201.jpg".
fn percent_encode(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~/".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

// ---------------------------------------------------------------------------------
// What the options leave out

/// Who is in the branch: the person, their ancestors or descendants (born or adopted,
/// as in the relationship calculator) up to the generations asked for, and partners.
fn branch_people(data: &TreeData, root: usize, branch: &Branch) -> Vec<bool> {
    let count = data.people.len();
    let mut kin = Kin::new();
    for family in &data.families {
        for child in &family.children {
            for (relation, partner) in [
                (child.relation1, family.partner1),
                (child.relation2, family.partner2),
            ] {
                if let Some(parent) = partner {
                    kin.add_child(child.person, parent, relation);
                }
            }
        }
        if let (Some(a), Some(b)) = (family.partner1, family.partner2) {
            kin.add_couple(a, b);
        }
    }
    let root = HashSet::from([root]);
    let mut people = root.clone();
    if branch.kind != BranchKind::Descendants {
        people.extend(kin.ancestors(&root, branch.generations));
    }
    if branch.kind != BranchKind::Ancestors {
        people.extend(kin.descendants(&root, branch.generations));
    }
    if branch.partners {
        people = kin.with_partners(&people);
    }
    (0..count).map(|index| people.contains(&index)).collect()
}

/// Keeps the people marked in `keep`, the couples with two of them still in, and the
/// sources, repositories and media that what is left uses.
fn keep_people(data: &mut TreeData, keep: &[bool]) {
    let new_index = renumber(keep);
    let moved = |index: usize| new_index.get(index).copied().flatten();
    let mut index = 0;
    data.people.retain(|_| {
        index += 1;
        keep.get(index - 1).copied().unwrap_or(false)
    });
    for person in &mut data.people {
        person.associations.retain_mut(|association| {
            moved(association.associate)
                .map(|new| association.associate = new)
                .is_some()
        });
    }
    data.families.retain_mut(|family| {
        family.partner1 = family.partner1.and_then(moved);
        family.partner2 = family.partner2.and_then(moved);
        family
            .children
            .retain_mut(|child| moved(child.person).map(|new| child.person = new).is_some());
        let partners =
            usize::from(family.partner1.is_some()) + usize::from(family.partner2.is_some());
        partners + family.children.len() >= 2
    });

    let mut used = vec![false; data.sources.len()];
    each_citations(data, |citations| {
        for citation in citations.iter() {
            if let Some(slot) = used.get_mut(citation.source) {
                *slot = true;
            }
        }
    });
    let new_source = renumber(&used);
    each_citations(data, |citations| {
        for citation in citations.iter_mut() {
            citation.source = new_source
                .get(citation.source)
                .copied()
                .flatten()
                .unwrap_or_default();
        }
    });
    let mut index = 0;
    data.sources.retain(|_| {
        index += 1;
        used[index - 1]
    });

    let mut used = vec![false; data.repositories.len()];
    for source in &data.sources {
        if let Some(slot) = source.repository.and_then(|index| used.get_mut(index)) {
            *slot = true;
        }
    }
    let new_repository = renumber(&used);
    for source in &mut data.sources {
        source.repository = source
            .repository
            .and_then(|index| new_repository.get(index).copied().flatten());
    }
    let mut index = 0;
    data.repositories.retain(|_| {
        index += 1;
        used[index - 1]
    });

    let used = used_media(data);
    let keep_media: Vec<bool> = (0..data.media.len())
        .map(|index| used.contains(&index))
        .collect();
    retain_media(data, &keep_media);
}

/// The new index of each kept item.
fn renumber(keep: &[bool]) -> Vec<Option<usize>> {
    let mut next = 0;
    keep.iter()
        .map(|&kept| {
            kept.then(|| {
                next += 1;
                next - 1
            })
        })
        .collect()
}

/// Applies the options to the data. Returns how many living people were limited.
fn limit(data: &mut TreeData, options: &ExportOptions, cutoff: i64, bulgarian: bool) -> usize {
    let used_before = used_media(data);
    let mut limited = 0;
    let any_clans = data.people.iter().any(|person| !person.clans.is_empty());
    if options.living != LivingPeople::All {
        let mut living = vec![false; data.people.len()];
        for (index, person) in data.people.iter_mut().enumerate() {
            if person.is_deceased(cutoff) {
                continue;
            }
            living[index] = true;
            limited += 1;
            let (name, other_names) = match options.living {
                LivingPeople::NamesOnly => (
                    person.name.clone(),
                    person
                        .other_names
                        .drain(..)
                        .map(|mut name| {
                            name.citations.clear();
                            name
                        })
                        .collect(),
                ),
                _ => (
                    NameFields {
                        given: if bulgarian {
                            "Жив човек"
                        } else {
                            "Living"
                        }
                        .to_string(),
                        ..NameFields::default()
                    },
                    Vec::new(),
                ),
            };
            *person = XPerson {
                sex: person.sex,
                living: person.living,
                name,
                other_names,
                // Said for everybody, so it does not tell who has a clan.
                clans_omitted: any_clans,
                ..XPerson::default()
            };
        }
        for family in &mut data.families {
            // Whether a living child inherits tells about their clans.
            for child in &mut family.children {
                if living.get(child.person) == Some(&true) {
                    child.inherit1 = ClanInherit::Auto;
                    child.inherit2 = ClanInherit::Auto;
                }
            }
            // What a couple did tells about the living partner too.
            let partners = [family.partner1, family.partner2];
            if partners
                .into_iter()
                .flatten()
                .any(|p| living.get(p) == Some(&true))
            {
                family.events.clear();
                family.note.clear();
                family.citations.clear();
                family.media.clear();
            }
        }
    }
    if !options.notes {
        for person in &mut data.people {
            person.note.clear();
            for event in &mut person.events {
                event.note.clear();
            }
        }
        for family in &mut data.families {
            family.note.clear();
            for event in &mut family.events {
                event.note.clear();
            }
        }
        for source in &mut data.sources {
            source.note.clear();
        }
        for repository in &mut data.repositories {
            repository.note.clear();
        }
        for media in &mut data.media {
            media.note.clear();
        }
        each_citations(data, |citations| {
            for citation in citations {
                citation.note.clear();
            }
        });
    }
    if !options.sources {
        each_citations(data, Vec::clear);
        data.sources.clear();
        data.repositories.clear();
    }
    if !options.media {
        for person in &mut data.people {
            person.media.clear();
            person.photo = None;
            for event in &mut person.events {
                event.media.clear();
            }
        }
        for family in &mut data.families {
            family.media.clear();
            for event in &mut family.events {
                event.media.clear();
            }
        }
        for source in &mut data.sources {
            source.media.clear();
        }
        data.media.clear();
    }
    // A file linked only with what is left out stays behind too.
    let used_after = used_media(data);
    let keep: Vec<bool> = (0..data.media.len())
        .map(|index| used_after.contains(&index) || !used_before.contains(&index))
        .collect();
    retain_media(data, &keep);
    limited
}

fn each_citations(data: &mut TreeData, mut f: impl FnMut(&mut Vec<XCitation>)) {
    for person in &mut data.people {
        f(&mut person.name_citations);
        f(&mut person.citations);
        for name in &mut person.other_names {
            f(&mut name.citations);
        }
        for event in &mut person.events {
            f(&mut event.citations);
        }
    }
    for family in &mut data.families {
        f(&mut family.citations);
        for event in &mut family.events {
            f(&mut event.citations);
        }
    }
}

fn used_media(data: &TreeData) -> HashSet<usize> {
    let mut used = HashSet::new();
    for person in &data.people {
        used.extend(person.media.iter().copied());
        used.extend(person.photo.map(|photo| photo.media));
        for event in &person.events {
            used.extend(event.media.iter().copied());
        }
    }
    for family in &data.families {
        used.extend(family.media.iter().copied());
        for event in &family.events {
            used.extend(event.media.iter().copied());
        }
    }
    for source in &data.sources {
        used.extend(source.media.iter().copied());
    }
    used
}

/// Keeps the media items marked in `keep` and renumbers the links to them.
fn retain_media(data: &mut TreeData, keep: &[bool]) {
    if keep.iter().all(|&kept| kept) {
        return;
    }
    let mut new_index = Vec::with_capacity(keep.len());
    let mut next = 0;
    for &kept in keep {
        new_index.push(kept.then(|| {
            next += 1;
            next - 1
        }));
    }
    let remap = |list: &mut Vec<usize>| {
        *list = list
            .iter()
            .filter_map(|&index| new_index.get(index).copied().flatten())
            .collect();
    };
    for person in &mut data.people {
        remap(&mut person.media);
        person.photo = person.photo.and_then(|mut photo| {
            photo.media = new_index.get(photo.media).copied().flatten()?;
            Some(photo)
        });
        for event in &mut person.events {
            remap(&mut event.media);
        }
    }
    for family in &mut data.families {
        remap(&mut family.media);
        for event in &mut family.events {
            remap(&mut event.media);
        }
    }
    for source in &mut data.sources {
        remap(&mut source.media);
    }
    let mut index = 0;
    data.media.retain(|_| {
        index += 1;
        keep.get(index - 1).copied().unwrap_or(true)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gedcom::{ImportOptions, import};
    use crate::tree::associations::AssociationRole;
    use crate::tree::branch::Around;
    use crate::tree::clans::tests::{child, clan, clans_of, couples, man, son};
    use crate::tree::dates::{Calendar, DateKind, DatePart, DateValue};
    use crate::tree::events::EventKind;
    use crate::tree::exchange::{
        XAssociation, XChild, XEvent, XFamily, XMedia, XName, XPhoto, XPlace, XRepository, XSource,
    };
    use crate::tree::families::ChildRelation;
    use crate::tree::families::FamilyKind;
    use crate::tree::media::{Crop, MediaKind, inspect_file};
    use crate::tree::people::{LivingStatus, OtherNameKind, Sex};
    use tempfile::TempDir;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        image::RgbImage::new(width, height)
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        bytes
    }

    fn date(kind: DateKind, year: i32, month: Option<u8>, day: Option<u8>) -> DateValue {
        DateValue {
            kind,
            calendar: Calendar::Gregorian,
            start: Some(DatePart { year, month, day }),
            end: None,
            text: String::new(),
        }
    }

    fn text_date(text: &str) -> DateValue {
        DateValue {
            kind: DateKind::Text,
            calendar: Calendar::Gregorian,
            start: None,
            end: None,
            text: text.to_string(),
        }
    }

    fn place(path: &str) -> Option<XPlace> {
        Some(XPlace {
            path: path.to_string(),
            latitude: None,
            longitude: None,
        })
    }

    fn event(kind: EventKind) -> XEvent {
        XEvent::new(kind)
    }

    fn citation(source: usize) -> XCitation {
        XCitation {
            source,
            page: "с. 12, акт 34".into(),
            date: Some(date(DateKind::Plain, 1890, Some(3), Some(6))),
            reliability: Some(3),
            note: "Първи ред\nвтори ред с имейл a@b.bg".into(),
        }
    }

    fn name(given: &str, patronymic: &str, surname: &str) -> NameFields {
        NameFields {
            given: given.into(),
            patronymic: patronymic.into(),
            surname: surname.into(),
            ..NameFields::default()
        }
    }

    const NOTE: &str = "<p>Първи абзац с @ и &amp;</p><p>Втори<br>ред</p>";

    /// A tree with everything the model can hold, with media from real files.
    fn sample(dir: &Path, with_other_sex: bool) -> TreeFile {
        let mut tree = TreeFile::create(&dir.join("оригинал.dzhins")).unwrap();
        let photo_path = dir.join("баба и дядо.png");
        fs::write(&photo_path, png(40, 20)).unwrap();
        let text_path = dir.join("акт.txt");
        fs::write(&text_path, "Акт за раждане № 34").unwrap();
        let photo = tree
            .store_file(&photo_path, &inspect_file(&photo_path).unwrap())
            .unwrap();
        let text = tree
            .store_file(&text_path, &inspect_file(&text_path).unwrap())
            .unwrap();

        let mut ivan = XPerson {
            sex: Sex::Male,
            name: NameFields {
                prefix: "д-р".into(),
                nickname: "Ваньо".into(),
                suffix: "мл.".into(),
                ..name("Иван", "Петров", "Желев")
            },
            name_citations: vec![citation(0)],
            other_names: vec![
                XName {
                    kind: OtherNameKind::Latin,
                    name: name("Ivan", "Petrov", "Zhelev"),
                    date: Some(text_date("след 1920")),
                    citations: vec![citation(1)],
                },
                XName {
                    kind: OtherNameKind::Alias,
                    name: name("Попа", "", ""),
                    date: None,
                    citations: Vec::new(),
                },
                XName {
                    kind: OtherNameKind::Religious,
                    name: name("Йоан", "", ""),
                    date: Some(date(DateKind::About, 1935, None, None)),
                    citations: Vec::new(),
                },
            ],
            note: NOTE.into(),
            citations: vec![citation(0), citation(1)],
            media: vec![0],
            photo: Some(XPhoto {
                media: 0,
                crop: Some(Crop::parse("1000,0,5000,10000").unwrap()),
            }),
            ..XPerson::default()
        };
        let mut birth = event(EventKind::Birth);
        birth.date = Some(date(DateKind::About, 1890, Some(3), None));
        birth.place = Some(XPlace {
            path: "с. Баня, обл. Пловдив, България".into(),
            latitude: Some(42.123456),
            longitude: Some(-24.75),
        });
        birth.note = "<p>Роден у дома.</p>".into();
        birth.citations = vec![citation(0)];
        birth.media = vec![1];
        let mut occupation = event(EventKind::Occupation);
        occupation.description = "учител".into();
        occupation.date = Some(DateValue {
            kind: DateKind::Period,
            calendar: Calendar::Gregorian,
            start: Some(DatePart {
                year: 1912,
                month: None,
                day: None,
            }),
            end: Some(DatePart {
                year: 1934,
                month: Some(6),
                day: None,
            }),
            text: String::new(),
        });
        let mut military = event(EventKind::Military);
        military.description = "Балканската война".into();
        military.date = Some(date(DateKind::Before, 1913, None, None));
        let mut other = event(EventKind::Other);
        other.custom_kind = "Кумство".into();
        other.description = "на Георги".into();
        let mut residence = event(EventKind::Residence);
        residence.description = "ул. „Шипка“ 5".into();
        residence.place = place("гр. Пловдив, обл. Пловдив, България");
        let mut baptism = event(EventKind::Baptism);
        baptism.date = Some(DateValue {
            calendar: Calendar::Julian,
            ..date(DateKind::Plain, 1890, Some(3), Some(20))
        });
        baptism.description = "в църквата „Св. Никола“".into();
        let education = event(EventKind::Education);
        ivan.events = vec![
            birth, baptism, military, occupation, residence, other, education,
        ];

        let mut maria = XPerson {
            sex: Sex::Female,
            name: NameFields {
                birth_surname: "Петрова".into(),
                ..name("Мария", "Стоянова", "Желева")
            },
            other_names: vec![XName {
                kind: OtherNameKind::Married,
                name: name("Мария", "", "Желева"),
                date: Some(date(DateKind::Plain, 1912, Some(5), Some(1))),
                citations: Vec::new(),
            }],
            ..XPerson::default()
        };
        let death = event(EventKind::Death);
        let mut burial = event(EventKind::Burial);
        burial.date = Some(text_date("по време на войната"));
        burial.place = place("с. Баня, обл. Пловдив, България");
        let mut award = event(EventKind::Award);
        award.description = "орден „Св. Александър“".into();
        let mut migration = event(EventKind::Migration);
        migration.date = Some(date(DateKind::Plain, 1925, None, None));
        let unnamed_other = event(EventKind::Other);
        maria.events = vec![migration, death, burial, award, unnamed_other];

        let georgi = XPerson {
            sex: Sex::Male,
            name: name("Георги", "Иванов", "Желев"),
            ..XPerson::default()
        };
        let elena = XPerson {
            sex: Sex::Female,
            name: name("Елена", "", "Желева"),
            ..XPerson::default()
        };
        let stoyan = XPerson {
            sex: if with_other_sex {
                Sex::Other
            } else {
                Sex::Unknown
            },
            name: NameFields {
                nickname: "Чичо".into(),
                ..NameFields::default()
            },
            ..XPerson::default()
        };
        let nikola = XPerson {
            sex: Sex::Male,
            name: name("Никола", "", "Колев"),
            ..XPerson::default()
        };

        let mut church = event(EventKind::ChurchMarriage);
        church.date = Some(date(DateKind::Plain, 1912, Some(5), Some(1)));
        church.description = "църквата „Св. Никола“; кум Стоян".into();
        church.place = place("с. Баня, обл. Пловдив, България");
        let mut civil = event(EventKind::CivilMarriage);
        civil.date = Some(date(DateKind::After, 1911, None, None));
        let mut separation = event(EventKind::Separation);
        separation.description = "по взаимно съгласие".into();
        separation.date = Some(DateValue {
            kind: DateKind::Between,
            calendar: Calendar::Gregorian,
            start: Some(DatePart {
                year: 1930,
                month: None,
                day: None,
            }),
            end: Some(DatePart {
                year: 1932,
                month: None,
                day: None,
            }),
            text: String::new(),
        });
        let mut engagement = event(EventKind::Engagement);
        engagement.date = Some(date(DateKind::Estimated, 1911, None, None));

        // Стоян was the kum at the wedding, Никола is a neighbour and Мария's godparent.
        ivan.associations = vec![
            XAssociation {
                associate: 4,
                role: AssociationRole::Kum,
                custom_role: String::new(),
            },
            XAssociation {
                associate: 5,
                role: AssociationRole::Other,
                custom_role: "съсед".into(),
            },
        ];
        maria.associations = vec![XAssociation {
            associate: 5,
            role: AssociationRole::Godparent,
            custom_role: String::new(),
        }];

        let data = TreeData {
            note: "<p>Родът на Желеви от Баня.</p>".into(),
            from_dzhins: false,
            people: vec![ivan, maria, georgi, elena, stoyan, nikola],
            families: vec![
                XFamily {
                    kind: FamilyKind::Marriage,
                    partner1: Some(0),
                    partner2: Some(1),
                    children: vec![
                        XChild {
                            person: 2,
                            relation1: ChildRelation::Biological,
                            relation2: ChildRelation::Biological,
                            inherit1: ClanInherit::Auto,
                            inherit2: ClanInherit::Auto,
                        },
                        XChild {
                            person: 3,
                            relation1: ChildRelation::Adopted,
                            relation2: ChildRelation::Step,
                            inherit1: ClanInherit::Auto,
                            inherit2: ClanInherit::Auto,
                        },
                        XChild {
                            person: 4,
                            relation1: ChildRelation::Foster,
                            relation2: ChildRelation::Foster,
                            inherit1: ClanInherit::Auto,
                            inherit2: ClanInherit::Auto,
                        },
                    ],
                    events: vec![engagement, civil, church, separation],
                    note: NOTE.into(),
                    citations: vec![citation(1)],
                    media: vec![0],
                },
                XFamily {
                    kind: FamilyKind::CivilUnion,
                    // The man first: the export writes him as HUSB (see the_husband_is_the_man).
                    partner1: Some(5),
                    partner2: Some(3),
                    ..XFamily::default()
                },
                XFamily {
                    kind: FamilyKind::Unknown,
                    partner1: Some(4),
                    partner2: None,
                    children: vec![XChild {
                        person: 5,
                        relation1: ChildRelation::Unknown,
                        relation2: ChildRelation::Unknown,
                        inherit1: ClanInherit::Auto,
                        inherit2: ClanInherit::Auto,
                    }],
                    ..XFamily::default()
                },
            ],
            sources: vec![
                XSource {
                    title: "Регистър за ражданията, с. Баня".into(),
                    author: "Община Баня".into(),
                    publication: "1890–1900".into(),
                    repository: Some(0),
                    note: NOTE.into(),
                    media: vec![1],
                },
                XSource {
                    title: "Спомени на баба".into(),
                    ..XSource::default()
                },
            ],
            repositories: vec![XRepository {
                name: "Държавен архив – Пловдив".into(),
                address: "ул. „Цар Иван Асен II“ 7, Пловдив".into(),
                note: "<p>Читалня от 9 ч.</p>".into(),
            }],
            media: vec![
                XMedia {
                    file_id: photo,
                    kind: MediaKind::Photo,
                    file_name: "баба и дядо.png".into(),
                    title: "Баба и дядо".into(),
                    date: Some(date(DateKind::About, 1912, None, None)),
                    place: place("с. Баня, обл. Пловдив, България"),
                    description: "Сватбата".into(),
                    note: "<p>От албума.</p>".into(),
                },
                XMedia {
                    file_id: text,
                    kind: MediaKind::Document,
                    file_name: "акт.txt".into(),
                    title: "Акт за раждане".into(),
                    date: Some(text_date("около Великден")),
                    place: None,
                    description: String::new(),
                    note: String::new(),
                },
            ],
        };
        tree.write_data(&data).unwrap();
        tree
    }

    fn options(format: ExportFormat) -> ExportOptions {
        ExportOptions {
            format,
            living: LivingPeople::All,
            notes: true,
            sources: true,
            media: true,
            language: "bg".into(),
            branch: None,
            people: None,
        }
    }

    /// The data with the stored files left out (their ids differ between trees).
    fn without_file_ids(mut data: TreeData) -> TreeData {
        for media in &mut data.media {
            media.file_id = 0;
        }
        data
    }

    fn round_trip(format: ExportFormat, extension: &str, other_sex: bool) -> (TreeData, TreeData) {
        let dir = TempDir::new().unwrap();
        let original = sample(dir.path(), other_sex);
        let target = dir.path().join(format!("изнесено.{extension}"));
        let report = export(&original, &target, &options(format)).unwrap();
        assert_eq!(report.people, 6);
        assert_eq!(report.families, 3);
        assert!(
            !dir.path()
                .join(format!("изнесено.{extension}.part"))
                .exists()
        );
        let (copy, import_report) = import(
            &target,
            &dir.path().join("копие.dzhins"),
            &ImportOptions {
                encoding: None,
                split_patronymic: false,
                language: "bg".into(),
            },
        )
        .unwrap();
        assert_eq!(import_report.warnings, Vec::new(), "{format:?}");
        let before = original.read_data().unwrap();
        let after = copy.read_data().unwrap();
        if format.with_files() {
            assert!(import_report.missing_files.is_empty());
            for (one, two) in before.media.iter().zip(&after.media) {
                assert_eq!(
                    original.read_file(one.file_id).unwrap(),
                    copy.read_file(two.file_id).unwrap()
                );
            }
        }
        original.close().unwrap();
        copy.close().unwrap();
        (without_file_ids(before), without_file_ids(after))
    }

    #[test]
    fn gedzip_round_trip_gives_the_same_data() {
        let (before, after) = round_trip(ExportFormat::Gedzip, "gdz", true);
        assert_eq!(
            before.people[0].associations.len(),
            2,
            "ASSO is in the sample"
        );
        assert_eq!(before.people, after.people);
        assert_eq!(before.families, after.families);
        assert_eq!(before.sources, after.sources);
        assert_eq!(before.repositories, after.repositories);
        assert_eq!(before.media, after.media);
    }

    #[test]
    fn gedcom_551_zip_round_trip_gives_the_same_data() {
        let (before, after) = round_trip(ExportFormat::Gedcom551Zip, "zip", false);
        assert_eq!(before, after);
    }

    #[test]
    fn gedcom_551_writes_other_sex_as_unknown() {
        let (before, after) = round_trip(ExportFormat::Gedcom551Zip, "zip", true);
        assert_eq!(before.people[4].sex, Sex::Other);
        assert_eq!(after.people[4].sex, Sex::Unknown);
    }

    /// Births with a time and a registration date, and marriages with both rites.
    fn event_details() -> TreeData {
        let born = |date: Option<DateValue>, time: Option<&str>, registered: DateValue| {
            let mut birth = event(EventKind::Birth);
            birth.date = date;
            birth.time = time.map(String::from);
            birth.registered = Some(registered);
            XPerson {
                name: name("Иван", "Петров", "Желев"),
                sex: Sex::Male,
                events: vec![birth],
                ..XPerson::default()
            }
        };
        let exact = |year, month, day| date(DateKind::Plain, year, Some(month), Some(day));
        let julian = |date| DateValue {
            calendar: Calendar::Julian,
            ..date
        };
        let mut people = vec![
            born(Some(exact(1890, 3, 5)), Some("14:30"), exact(1891, 4, 12)),
            born(
                Some(julian(exact(1890, 2, 21))),
                Some("00:05"),
                julian(exact(1890, 3, 1)),
            ),
            born(None, None, text_date("по време на войната")),
        ];
        people[0].events[0].note = "<p>Роден у дома.</p>".into();
        let couple = |partner1, partner2, marriage| XFamily {
            kind: FamilyKind::Marriage,
            partner1: Some(partner1),
            partner2: Some(partner2),
            events: vec![marriage],
            ..XFamily::default()
        };
        let mut wedding = event(EventKind::CivilMarriage);
        wedding.both_rites = true;
        wedding.date = Some(exact(1912, 5, 1));
        wedding.time = Some("11:00".into());
        wedding.place = place("с. Баня, обл. Пловдив, България");
        wedding.description = "голяма сватба".into();
        wedding.note = "<p>С оркестър.</p>".into();
        wedding.citations = vec![citation(0)];
        let mut undated = event(EventKind::ChurchMarriage);
        undated.both_rites = true;
        TreeData {
            people,
            families: vec![couple(0, 1, wedding), couple(0, 2, undated)],
            sources: vec![XSource {
                title: "Регистър".into(),
                ..XSource::default()
            }],
            ..TreeData::default()
        }
    }

    #[test]
    fn time_registration_and_both_rites_round_trip() {
        for format in [ExportFormat::Gedcom551, ExportFormat::Gedcom7] {
            for (language, notes) in [("bg", true), ("en", true), ("bg", false)] {
                let dir = TempDir::new().unwrap();
                let mut original = TreeFile::create(&dir.path().join("а.dzhins")).unwrap();
                original.write_data(&event_details()).unwrap();
                let target = dir.path().join("изнесено.ged");
                let options = ExportOptions {
                    notes,
                    language: language.into(),
                    ..options(format)
                };
                export(&original, &target, &options).unwrap();
                let (copy, report) = import(
                    &target,
                    &dir.path().join("копие.dzhins"),
                    &ImportOptions {
                        encoding: None,
                        split_patronymic: false,
                        language: "bg".into(),
                    },
                )
                .unwrap();
                assert_eq!(report.warnings, Vec::new());
                let mut before = original.read_data().unwrap();
                if !notes {
                    before.people[0].events[0].note.clear();
                    before.families[0].events[0].note.clear();
                    before.families[0].events[0].citations[0].note.clear();
                }
                assert_eq!(before, copy.read_data().unwrap(), "{format:?} {language}");
                original.close().unwrap();
                copy.close().unwrap();
            }
        }
    }

    #[test]
    fn time_registration_and_both_rites_as_lines() {
        let dir = TempDir::new().unwrap();
        let mut tree = TreeFile::create(&dir.path().join("а.dzhins")).unwrap();
        tree.write_data(&event_details()).unwrap();
        let text = |format, language: &str| {
            let target = dir.path().join("изнесено.ged");
            let options = ExportOptions {
                language: language.into(),
                ..options(format)
            };
            export(&tree, &target, &options).unwrap();
            fs::read_to_string(&target).unwrap().replace("\r\n", "\n")
        };
        for format in [ExportFormat::Gedcom551, ExportFormat::Gedcom7] {
            let bg = text(format, "bg");
            assert!(bg.contains(
                "1 BIRT\n2 DATE 5 MAR 1890\n3 TIME 14:30\n2 _REGDATE 12 APR 1891\n2 NOTE Роден у дома.\n2 NOTE записан на 12 APR 1891\n"
            ));
            assert!(bg.contains("2 NOTE записан на JULIAN 1 MAR 1890\n"));
            assert!(bg.contains("2 NOTE записан на по време на войната\n"));
            for marker in ["Civil", "Religious"] {
                assert!(bg.contains(&format!(
                    "1 MARR\n2 TYPE {marker}; голяма сватба\n2 DATE 1 MAY 1912\n3 TIME 11:00\n2 PLAC с. Баня, обл. Пловдив, България\n2 NOTE С оркестър.\n2 SOUR @S1@\n"
                )));
            }
            assert!(bg.contains("1 MARR Y\n2 TYPE Religious\n1 MARR Y\n2 TYPE Civil\n"));
            assert!(text(format, "en").contains("2 NOTE registered on 12 APR 1891\n"));
        }
        assert!(text(ExportFormat::Gedcom551, "bg").contains("2 _REGDATE (по време на войната)\n"));
        assert!(
            text(ExportFormat::Gedcom7, "bg")
                .contains("2 _REGDATE\n3 PHRASE по време на войната\n")
        );
        tree.close().unwrap();
    }

    #[test]
    fn ged_without_files_points_to_media_paths() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        for (format, path) in [
            (ExportFormat::Gedcom551, "1 FILE media/баба и дядо.png"),
            (
                ExportFormat::Gedcom7,
                "1 FILE media/%D0%B1%D0%B0%D0%B1%D0%B0%20%D0%B8%20%D0%B4%D1%8F%D0%B4%D0%BE.png",
            ),
        ] {
            let target = dir.path().join("изнесено.ged");
            let report = export(&tree, &target, &options(format)).unwrap();
            assert_eq!(report.files, 0);
            assert_eq!(report.media, 2);
            let text = fs::read_to_string(&target).unwrap();
            assert!(text.contains(path), "{format:?}");
        }
        tree.close().unwrap();
    }

    #[test]
    fn living_people_names_only_or_hidden() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        let mut data = tree.read_data().unwrap();
        // Иван and Мария count as deceased (born 1890, a death); the rest as living.
        let cutoff = deceased_cutoff();
        let mut names_only = data.clone();
        let limited = limit(
            &mut names_only,
            &ExportOptions {
                living: LivingPeople::NamesOnly,
                ..options(ExportFormat::Gedcom551)
            },
            cutoff,
            true,
        );
        assert_eq!(limited, 4);
        assert_eq!(names_only.people[0], data.people[0]);
        assert_eq!(names_only.people[2].name, data.people[2].name);
        // Елена's couple with Никола (both living) keeps no events; the old couple does.
        assert_eq!(names_only.families[0].events.len(), 4);
        assert!(names_only.families[1].events.is_empty());

        let limited = limit(
            &mut data,
            &ExportOptions {
                living: LivingPeople::Hidden,
                notes: false,
                sources: false,
                ..options(ExportFormat::Gedcom551)
            },
            cutoff,
            false,
        );
        assert_eq!(limited, 4);
        assert_eq!(data.people[3].name.given, "Living");
        assert!(data.people[3].name.surname.is_empty());
        assert_eq!(data.people[3].sex, Sex::Female);
        assert!(data.people[0].note.is_empty());
        assert!(data.people[0].citations.is_empty());
        assert!(data.sources.is_empty() && data.repositories.is_empty());
        // The document was linked only with a source and Иван's birth; the birth stays.
        assert_eq!(data.media.len(), 2);
        tree.close().unwrap();
    }

    #[test]
    fn media_linked_only_with_what_is_left_out_stays_behind() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        let mut data = tree.read_data().unwrap();
        // The document only with the source.
        data.people[0].events[0].media.clear();
        limit(
            &mut data,
            &ExportOptions {
                sources: false,
                ..options(ExportFormat::Gedcom551)
            },
            deceased_cutoff(),
            true,
        );
        assert_eq!(data.media.len(), 1);
        assert_eq!(data.media[0].file_name, "баба и дядо.png");
        assert_eq!(data.people[0].photo.map(|photo| photo.media), Some(0));

        let mut data = tree.read_data().unwrap();
        limit(
            &mut data,
            &ExportOptions {
                media: false,
                ..options(ExportFormat::Gedcom551)
            },
            deceased_cutoff(),
            true,
        );
        assert!(data.media.is_empty());
        assert!(data.people[0].photo.is_none() && data.sources[0].media.is_empty());
        tree.close().unwrap();
    }

    #[test]
    fn a_failed_export_keeps_the_old_file() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        let target = dir.path().join("няма такава папка").join("изнесено.ged");
        assert!(export(&tree, &target, &options(ExportFormat::Gedcom551)).is_err());
        let target = dir.path().join("стар.ged");
        fs::write(&target, "старо").unwrap();
        export(&tree, &target, &options(ExportFormat::Gedcom7)).unwrap();
        assert!(fs::read_to_string(&target).unwrap().contains("2 VERS 7.0"));
        tree.close().unwrap();
    }

    #[test]
    fn the_husband_is_the_man() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        let mut data = tree.read_data().unwrap();
        let family = &mut data.families[0];
        family.partner1 = Some(1);
        family.partner2 = Some(0);
        family.children[1].inherit2 = ClanInherit::On;
        let text = write::write(
            &data,
            &WriteOptions {
                version: Version::V551,
                bulgarian: true,
                media_paths: &[],
                file_name: "x.ged",
                now: (2026, 12, 5, 0, 0, 0),
            },
        );
        assert!(text.contains("0 @F1@ FAM\r\n1 HUSB @I1@\r\n1 WIFE @I2@\r\n"));
        // Елена: adopted by partner 1 (now the wife), a stepchild of partner 2.
        assert!(text.contains("1 CHIL @I4@\r\n2 _FREL Step\r\n2 _MREL Adopted\r\n2 _FCLAN Y\r\n"));
        tree.close().unwrap();
    }

    fn branch(person: usize, kind: BranchKind, generations: Option<u32>, partners: bool) -> Branch {
        Branch {
            person: i64::try_from(person).unwrap(),
            kind,
            generations,
            partners,
        }
    }

    fn given(data: &TreeData) -> Vec<&str> {
        data.people.iter().map(|p| p.name.given.as_str()).collect()
    }

    /// Every source, repository and media item left is used by something left.
    fn all_used(data: &mut TreeData) {
        let mut sources = HashSet::new();
        each_citations(data, |citations| {
            sources.extend(citations.iter().map(|citation| citation.source));
        });
        assert_eq!(sources.len(), data.sources.len());
        let repositories: HashSet<usize> = data
            .sources
            .iter()
            .filter_map(|source| source.repository)
            .collect();
        assert_eq!(repositories.len(), data.repositories.len());
        assert_eq!(used_media(data).len(), data.media.len());
    }

    /// Branches of the sample: Иван and Мария have Георги, Елена (adopted by Иван, a
    /// stepdaughter of Мария) and Стоян (fostered); Стоян is Никола's father, and Никола
    /// lives with Елена.
    fn branch_of(data: &TreeData, branch: &Branch) -> TreeData {
        let mut kept = data.clone();
        let keep = branch_people(data, usize::try_from(branch.person).unwrap(), branch);
        keep_people(&mut kept, &keep);
        all_used(&mut kept);
        kept
    }

    #[test]
    fn a_branch_keeps_its_people_couples_and_what_they_use() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        let data = tree.read_data().unwrap();

        // Иван's descendants: Георги and the adopted Елена, not the fostered Стоян; with
        // the partners, Мария and Елена's Никола.
        let kept = branch_of(&data, &branch(0, BranchKind::Descendants, None, true));
        assert_eq!(given(&kept), ["Иван", "Мария", "Георги", "Елена", "Никола"]);
        assert_eq!(kept.families.len(), 2);
        let children: Vec<usize> = kept.families[0].children.iter().map(|c| c.person).collect();
        assert_eq!(children, [2, 3]);
        assert_eq!(kept.families[1].partner1, Some(4));
        assert_eq!(kept.families[1].partner2, Some(3));
        assert_eq!(kept.people[0].associations[0].associate, 4);

        // Without the partners: Мария leaves the couple, Елена's couple is gone, and so
        // are the other relations to Никола.
        let kept = branch_of(&data, &branch(0, BranchKind::Descendants, None, false));
        assert_eq!(given(&kept), ["Иван", "Георги", "Елена"]);
        assert_eq!(kept.families.len(), 1);
        assert_eq!(kept.families[0].partner2, None);
        assert!(kept.people.iter().all(|p| p.associations.is_empty()));

        // Никола's ancestors: his father Стоян, but not Стоян's foster parents.
        let kept = branch_of(&data, &branch(5, BranchKind::Ancestors, None, false));
        // Стоян has a nickname only.
        assert_eq!(given(&kept), ["", "Никола"]);
        assert_eq!(kept.people[0].name.nickname, "Чичо");
        assert_eq!(kept.families.len(), 1);

        // One generation both ways from Елена: Иван (Мария is a stepmother), and partners.
        let kept = branch_of(&data, &branch(3, BranchKind::Both, Some(1), true));
        assert_eq!(given(&kept), ["Иван", "Мария", "Елена", "Никола"]);
        // No generations: only Никола and his partner.
        let kept = branch_of(&data, &branch(5, BranchKind::Both, Some(0), true));
        assert_eq!(given(&kept), ["Елена", "Никола"]);
        tree.close().unwrap();
    }

    #[test]
    fn a_branch_is_exported_from_the_chosen_person() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), true);
        let mut ids: Vec<i64> = tree.list_people().unwrap().iter().map(|p| p.id).collect();
        ids.sort_unstable();
        let target = dir.path().join("клон.ged");
        let report = export(
            &tree,
            &target,
            &ExportOptions {
                branch: Some(Branch {
                    person: ids[5],
                    kind: BranchKind::Ancestors,
                    generations: None,
                    partners: false,
                }),
                ..options(ExportFormat::Gedcom551)
            },
        )
        .unwrap();
        assert_eq!((report.people, report.families), (2, 1));
        let text = fs::read_to_string(&target).unwrap();
        assert!(text.contains("/Колев/") && text.contains("NICK Чичо"));
        assert!(!text.contains("Георги"));

        let missing = ExportOptions {
            branch: Some(branch(999, BranchKind::Both, None, true)),
            ..options(ExportFormat::Gedcom551)
        };
        assert_eq!(
            export(&tree, &target, &missing).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
        tree.close().unwrap();
    }

    #[test]
    fn options_from_json() {
        let options: ExportOptions =
            serde_json::from_str(r#"{"format":"gedcom551Zip","living":"namesOnly"}"#).unwrap();
        assert_eq!(options.format, ExportFormat::Gedcom551Zip);
        assert_eq!(options.living, LivingPeople::NamesOnly);
        assert!(options.notes && options.sources && options.media);
        assert_eq!(options.branch, None);
        let options: ExportOptions = serde_json::from_str(
            r#"{"format":"gedcom7","branch":{"person":5,"kind":"descendants","generations":3}}"#,
        )
        .unwrap();
        assert_eq!(
            options.branch,
            Some(Branch {
                person: 5,
                kind: BranchKind::Descendants,
                generations: Some(3),
                partners: true,
            })
        );
        let _ = LivingStatus::Auto;
    }

    /// Exports a tree and imports the file into a new one.
    fn copy_of(tree: &TreeFile, dir: &Path, options: &ExportOptions) -> TreeFile {
        let extension = match options.format {
            ExportFormat::Gedcom551 | ExportFormat::Gedcom7 => "ged",
            ExportFormat::Gedcom551Zip => "zip",
            ExportFormat::Gedzip => "gdz",
        };
        let target = dir.join(format!("файл.{extension}"));
        export(tree, &target, options).unwrap();
        import_file(&target, dir)
    }

    fn import_file(file: &Path, dir: &Path) -> TreeFile {
        let new = TempDir::new_in(dir).unwrap().keep().join("копие.dzhins");
        let options = ImportOptions {
            encoding: None,
            split_patronymic: false,
            language: "bg".into(),
        };
        import(file, &new, &options).unwrap().0
    }

    /// "Иван: Желеви от Петър; Петрови" for everybody, by name.
    fn all_clans(tree: &TreeFile) -> Vec<String> {
        let mut out: Vec<String> = tree
            .list_people()
            .unwrap()
            .iter()
            .map(|p| {
                let mut clans = clans_of(tree, p.id);
                clans.sort_unstable();
                format!("{}: {}", p.name.given, clans.join("; "))
            })
            .collect();
        out.sort_unstable();
        out
    }

    /// Петър (Желеви) → Иван (also Петрови) → Стоян (without Желеви) → Борис;
    /// Петър → Васил, adopted, who inherits, and Георги, who does not.
    fn clan_tree(dir: &Path) -> (TreeFile, i64) {
        let mut tree = TreeFile::create(&dir.join("джинсове.dzhins")).unwrap();
        let petar = man(&mut tree, "Петър");
        let ivan = son(&mut tree, petar, "Иван");
        let stoyan = son(&mut tree, ivan, "Стоян");
        son(&mut tree, stoyan, "Борис");
        son(&mut tree, petar, "Васил");
        son(&mut tree, petar, "Георги");
        let couple = couples(&tree, petar)[0];
        let mut data = tree.get_family(couple).unwrap().data;
        data.children[1].relation1 = ChildRelation::Adopted;
        data.children[1].inherit1 = ClanInherit::On;
        data.children[2].inherit1 = ClanInherit::Off;
        tree.update_family(couple, data).unwrap();
        let zhelevi = tree.create_clan(clan("Желеви"), Some(petar)).unwrap();
        tree.create_clan(clan("Петрови"), Some(ivan)).unwrap();
        tree.remove_person_clan(stoyan, zhelevi).unwrap();
        (tree, ivan)
    }

    const CLAN_TREE: [&str; 6] = [
        "Борис: Петрови от Иван",
        "Васил: Желеви от Петър",
        "Георги: ",
        "Иван: Желеви от Петър; Петрови",
        "Петър: Желеви",
        "Стоян: Петрови от Иван",
    ];

    #[test]
    fn clans_round_trip() {
        let dir = TempDir::new().unwrap();
        let (tree, _) = clan_tree(dir.path());
        assert_eq!(all_clans(&tree), CLAN_TREE);
        for format in [ExportFormat::Gedcom551, ExportFormat::Gedzip] {
            for language in ["bg", "en"] {
                let options = ExportOptions {
                    language: language.into(),
                    ..options(format)
                };
                let mut copy = copy_of(&tree, dir.path(), &options);
                assert_eq!(all_clans(&copy), CLAN_TREE, "{format:?} {language}");
                assert_eq!(tree.read_data().unwrap(), copy.read_data().unwrap());
                // The removal and the grants are real, not only what is shown.
                let people = copy.list_people().unwrap();
                let id = |given: &str| people.iter().find(|p| p.name.given == given).unwrap().id;
                let clans = copy.clans().unwrap().clans;
                let zhelevi = clans.iter().find(|c| c.data.name == "Желеви").unwrap().id;
                copy.add_person_clan(id("Стоян"), zhelevi).unwrap();
                assert_eq!(
                    clans_of(&copy, id("Борис")),
                    ["Желеви от Петър", "Петрови от Иван"]
                );
                copy.close().unwrap();
            }
        }
    }

    #[test]
    fn clans_as_lines() {
        let dir = TempDir::new().unwrap();
        let (tree, _) = clan_tree(dir.path());
        let target = dir.path().join("а.ged");
        export(&tree, &target, &options(ExportFormat::Gedcom551)).unwrap();
        let text = fs::read_to_string(&target).unwrap();
        assert!(text.contains(
            "1 SEX M\r\n1 FACT Желеви\r\n2 TYPE Джинс\r\n1 FACT Петрови\r\n2 TYPE Джинс\r\n"
        ));
        assert!(text.contains("2 _FCLAN Y\r\n"));
        assert!(text.contains("2 _FCLAN N\r\n"));
        assert!(!text.contains("_MCLAN"));
        assert!(!text.contains("_CLANS"));

        // Another program that keeps the facts: nobody is said to lack a clan.
        let other = text.replace("1 SOUR DZHINS", "1 SOUR OTHER");
        fs::write(&target, other).unwrap();
        let copy = import_file(&target, dir.path());
        assert!(all_clans(&copy).contains(&"Стоян: Желеви от Петър; Петрови от Иван".into()));
        assert!(all_clans(&copy).contains(&"Борис: Желеви от Петър; Петрови от Иван".into()));
    }

    #[test]
    fn clans_of_living_people_are_not_told_and_not_taken_off() {
        let dir = TempDir::new().unwrap();
        let (mut tree, ivan) = clan_tree(dir.path());
        // The others are living.
        deceased(&mut tree, &["Петър", "Борис"]);
        let options = ExportOptions {
            living: LivingPeople::NamesOnly,
            ..options(ExportFormat::Gedcom7)
        };
        let target = dir.path().join("файл.ged");
        let copy = copy_of(&tree, dir.path(), &options);
        let text = fs::read_to_string(&target).unwrap();
        assert_eq!(text.matches("1 FACT ").count(), 2, "Петър and Борис");
        assert_eq!(text.matches("1 _CLANS OMITTED\r\n").count(), 4);
        assert_eq!(
            all_clans(&copy),
            [
                "Борис: Петрови",
                "Васил: ",
                "Георги: ",
                "Иван: ",
                "Петър: Желеви",
                "Стоян: ",
            ]
        );
        assert_eq!(removals(copy), 0);

        // A tree without clans has nothing to say.
        for clan in tree.clans().unwrap().clans {
            tree.delete_clan(clan.id).unwrap();
        }
        export(&tree, &target, &options).unwrap();
        assert!(!fs::read_to_string(&target).unwrap().contains("_CLANS"));
        assert!(tree.get_person(ivan).is_ok());
    }

    /// Marks people as deceased, by given name.
    fn deceased(tree: &mut TreeFile, names: &[&str]) {
        for person in tree.list_people().unwrap() {
            if names.contains(&person.name.given.as_str()) {
                let mut data = tree.get_person(person.id).unwrap().data;
                data.living = LivingStatus::Deceased;
                tree.update_person(person.id, data).unwrap();
            }
        }
    }

    /// How many clans are taken off in the file, also those that change nothing shown.
    /// Closes the tree, because an open one locks its file.
    fn removals(tree: TreeFile) -> i64 {
        let path = tree.path().to_path_buf();
        tree.close().unwrap();
        rusqlite::Connection::open(path)
            .unwrap()
            .query_row(
                "SELECT count(*) FROM person_clan WHERE granted = 0",
                [],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn inherit_flags_of_living_children_are_not_told() {
        let dir = TempDir::new().unwrap();
        let mut tree = TreeFile::create(&dir.path().join("отметки.dzhins")).unwrap();
        let petar = man(&mut tree, "Петър");
        for given in ["Васил", "Георги", "Коста"] {
            son(&mut tree, petar, given);
        }
        let mara = child(&mut tree, petar, "Мара", Sex::Female);
        // Мара becomes the wife, before there is a clan she would keep.
        let couple = couples(&tree, petar)[0];
        let mut data = tree.get_family(couple).unwrap().data;
        data.children.retain(|child| child.person_id != mara);
        data.partner2 = Some(mara);
        tree.update_family(couple, data).unwrap();
        tree.create_clan(clan("Желеви"), Some(petar)).unwrap();
        deceased(&mut tree, &["Петър", "Коста"]);
        // The father is partner 2 in the second round.
        for father_first in [true, false] {
            let mut data = tree.get_family(couple).unwrap().data;
            (data.partner1, data.partner2) = if father_first {
                (Some(petar), Some(mara))
            } else {
                (Some(mara), Some(petar))
            };
            let people = tree.list_people().unwrap();
            for child in &mut data.children {
                let person = people.iter().find(|p| p.id == child.person_id).unwrap();
                let inherit = match person.name.given.as_str() {
                    "Васил" => ClanInherit::On,
                    _ => ClanInherit::Off,
                };
                child.inherit1 = inherit;
                child.inherit2 = inherit;
            }
            tree.update_family(couple, data).unwrap();

            for format in [ExportFormat::Gedcom551, ExportFormat::Gedcom7] {
                for (living, on, off) in [
                    (LivingPeople::All, 1, 2),
                    (LivingPeople::NamesOnly, 0, 1),
                    (LivingPeople::Hidden, 0, 1),
                ] {
                    let options = ExportOptions {
                        living,
                        ..options(format)
                    };
                    let copy = copy_of(&tree, dir.path(), &options);
                    let text = fs::read_to_string(dir.path().join("файл.ged")).unwrap();
                    let case = format!("{father_first} {format:?} {living:?}");
                    for tag in ["_FCLAN", "_MCLAN"] {
                        let count = |value| text.matches(&format!("2 {tag} {value}\r\n")).count();
                        assert_eq!((count("Y"), count("N")), (on, off), "{case} {tag}");
                    }
                    // The flags left are those of the deceased Коста.
                    let data = tree.read_data().unwrap();
                    let kosta = data.people.iter().position(|p| p.name.given == "Коста");
                    let link = format!("1 CHIL @I{}@\r\n", kosta.unwrap() + 1);
                    let after = text.split_once(&link).unwrap().1;
                    assert!(after.starts_with("2 _FCLAN N\r\n2 _MCLAN N\r\n"), "{case}");

                    // Only Петър has the clan again, and Васил when all is told.
                    let holders = all_clans(&copy)
                        .iter()
                        .filter(|line| line.contains("Желеви"))
                        .count();
                    let expected = if living == LivingPeople::All { 2 } else { 1 };
                    assert_eq!(holders, expected, "{case}");
                    assert_eq!(removals(copy), 0, "{case}");
                }
            }
        }
    }

    #[test]
    fn clans_around_a_living_person_stay() {
        // Only Иван is living. Who gets Желеви in the tree, and what the copy says.
        for (founder, expected) in [
            ("Петър", ["Иван: ", "Петър: Желеви", "Стоян: Желеви"]),
            ("Иван", ["Иван: ", "Петър: ", "Стоян: Желеви"]),
        ] {
            let dir = TempDir::new().unwrap();
            let mut tree = TreeFile::create(&dir.path().join("род.dzhins")).unwrap();
            let petar = man(&mut tree, "Петър");
            let ivan = son(&mut tree, petar, "Иван");
            son(&mut tree, ivan, "Стоян");
            let founder = if founder == "Петър" { petar } else { ivan };
            tree.create_clan(clan("Желеви"), Some(founder)).unwrap();
            deceased(&mut tree, &["Петър", "Стоян"]);
            let options = ExportOptions {
                living: LivingPeople::NamesOnly,
                ..options(ExportFormat::Gedcom551)
            };
            let copy = copy_of(&tree, dir.path(), &options);
            assert_eq!(all_clans(&copy), expected);
            assert_eq!(removals(copy), 0);
        }
    }

    #[test]
    fn a_branch_keeps_the_clans_without_the_founder() {
        let dir = TempDir::new().unwrap();
        let (tree, ivan) = clan_tree(dir.path());
        let options = ExportOptions {
            branch: Some(Branch {
                person: ivan,
                kind: BranchKind::Descendants,
                generations: None,
                partners: true,
            }),
            ..options(ExportFormat::Gedcom551)
        };
        let copy = copy_of(&tree, dir.path(), &options);
        assert_eq!(
            all_clans(&copy),
            [
                "Борис: Петрови от Иван",
                "Иван: Желеви; Петрови",
                "Стоян: Петрови от Иван",
            ]
        );
    }

    #[test]
    fn chosen_people_are_exported_and_imported() {
        let dir = TempDir::new().unwrap();
        let (tree, ivan) = clan_tree(dir.path());
        let people = tree
            .extend_selection(&[ivan], Some(Around::Descendants))
            .unwrap();
        let chosen = |people: &[i64]| ExportOptions {
            people: Some(people.to_vec()),
            ..options(ExportFormat::Gedcom551)
        };
        let copy = copy_of(&tree, dir.path(), &chosen(&people));
        // The same as the copy into a new tree.
        let mut part = TreeFile::create(&dir.path().join("част.dzhins")).unwrap();
        tree.copy_people_to(&people, &mut part).unwrap();
        for copy in [&copy, &part] {
            assert_eq!(
                all_clans(copy),
                [
                    "Борис: Петрови от Иван",
                    "Иван: Желеви; Петрови",
                    "Стоян: Петрови от Иван",
                ]
            );
        }
        let shape = |tree: &TreeFile| {
            let data = tree.read_data().unwrap();
            let families: Vec<_> = data
                .families
                .iter()
                .map(|family| {
                    let children: Vec<usize> = family.children.iter().map(|c| c.person).collect();
                    (family.partner1, family.partner2, children)
                })
                .collect();
            let names: Vec<String> = data.people.iter().map(|p| p.name.given.clone()).collect();
            (names, families)
        };
        assert_eq!(shape(&copy), shape(&part));
        assert_eq!(shape(&copy).0.len(), people.len());

        let code = |options: &ExportOptions| {
            export(&tree, &dir.path().join("не.ged"), options)
                .unwrap_err()
                .code
        };
        assert_eq!(code(&chosen(&[])), ErrorCode::InvalidInput);
        assert_eq!(code(&chosen(&[ivan, 999])), ErrorCode::RecordNotFound);
        let both = ExportOptions {
            branch: Some(branch(1, BranchKind::Both, None, true)),
            ..chosen(&[ivan])
        };
        assert_eq!(code(&both), ErrorCode::InvalidInput);
    }

    #[test]
    fn clans_of_a_strange_file() {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("чужд.ged");
        // Иван and Петър are each other's fathers; Стоян is a son of Петър.
        let long = "я".repeat(60);
        fs::write(
            &file,
            format!(
                "0 HEAD
1 SOUR DZHINS
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Иван
1 SEX M
1 FACT Желеви
2 TYPE джинс
2 DATE 1900
0 @I2@ INDI
1 NAME Петър
1 SEX M
1 FACT ЖЕЛЕВИ
2 TYPE Джинс
0 @I3@ INDI
1 NAME Стоян
1 SEX M
1 FACT Желеви
2 TYPE Джинс
0 @I4@ INDI
1 NAME Ана
1 SEX F
1 EVEN Желеви
2 TYPE Джинс
1 FACT
2 TYPE Джинс
1 FACT {long}
2 TYPE Джинс
0 @F1@ FAM
1 HUSB @I1@
1 CHIL @I2@
0 @F2@ FAM
1 HUSB @I2@
1 CHIL @I1@
1 CHIL @I3@
0 TRLR
"
            ),
        )
        .unwrap();
        let tree = import_file(&file, dir.path());
        let clipped = "я".repeat(50);
        assert_eq!(
            all_clans(&tree),
            [
                format!("Ана: {clipped}"),
                "Иван: Желеви".into(),
                "Петър: Желеви от Иван".into(),
                "Стоян: Желеви от Иван".into(),
            ]
        );
        let data = tree.read_data().unwrap();
        assert_eq!(data.people[3].events.len(), 2, "EVEN and the empty FACT");
        assert!(data.people[0].note.contains("FACT › DATE 1900"));
        let clans = tree.clans().unwrap().clans;
        assert_ne!(clans[0].data.color, clans[1].data.color);
    }

    #[cfg(windows)]
    #[test]
    fn packages_with_files_are_marked_as_from_the_internet() {
        let dir = TempDir::new().unwrap();
        let tree = sample(dir.path(), false);
        let mark = |path: &Path| {
            let mut stream = path.as_os_str().to_owned();
            stream.push(":Zone.Identifier");
            fs::read_to_string(stream).ok()
        };
        for (format, extension, marked) in [
            (ExportFormat::Gedzip, "gdz", true),
            (ExportFormat::Gedcom551Zip, "zip", true),
            (ExportFormat::Gedcom7, "v7.ged", false),
            (ExportFormat::Gedcom551, "ged", false),
        ] {
            let target = dir.path().join(format!("изнесено.{extension}"));
            // Over a file without the mark.
            fs::write(&target, b"old").unwrap();
            export(&tree, &target, &options(format)).unwrap();
            assert_eq!(
                mark(&target).as_deref(),
                marked.then_some("[ZoneTransfer]\r\nZoneId=3\r\n"),
                "{extension}"
            );
        }
    }
}
