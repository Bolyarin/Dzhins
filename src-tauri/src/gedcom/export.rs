//! The GEDCOM export (spec 8.2): the options, what they leave out, and the `.ged`,
//! `.zip` or `.gdz` written through a temporary file next to the target.

use super::write::{self, Version, WriteOptions};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::tree::TreeFile;
use crate::tree::exchange::{TreeData, XCitation, XPerson, deceased_cutoff};
use crate::tree::media::{mime_for_extension, safe_file_name};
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
    let mut data = tree.read_data()?;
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

/// Applies the options to the data. Returns how many living people were limited.
fn limit(data: &mut TreeData, options: &ExportOptions, cutoff: i64, bulgarian: bool) -> usize {
    let used_before = used_media(data);
    let mut limited = 0;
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
                ..XPerson::default()
            };
        }
        // What a couple did tells about the living partner too.
        for family in &mut data.families {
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
    use crate::tree::dates::{Calendar, DateKind, DatePart, DateValue};
    use crate::tree::events::EventKind;
    use crate::tree::exchange::{
        XAssociation, XChild, XEvent, XFamily, XMedia, XName, XPhoto, XPlace, XRepository, XSource,
    };
    use crate::tree::families::{ChildRelation, FamilyKind};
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
                        },
                        XChild {
                            person: 3,
                            relation1: ChildRelation::Adopted,
                            relation2: ChildRelation::Step,
                        },
                        XChild {
                            person: 4,
                            relation1: ChildRelation::Foster,
                            relation2: ChildRelation::Foster,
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
        assert!(text.contains("1 CHIL @I4@\r\n2 _FREL Step\r\n2 _MREL Adopted\r\n"));
        tree.close().unwrap();
    }

    #[test]
    fn options_from_json() {
        let options: ExportOptions =
            serde_json::from_str(r#"{"format":"gedcom551Zip","living":"namesOnly"}"#).unwrap();
        assert_eq!(options.format, ExportFormat::Gedcom551Zip);
        assert_eq!(options.living, LivingPeople::NamesOnly);
        assert!(options.notes && options.sources && options.media);
        let _ = LivingStatus::Auto;
    }
}
