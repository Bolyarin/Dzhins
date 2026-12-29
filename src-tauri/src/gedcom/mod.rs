//! GEDCOM import (spec 8.1).
//!
//! The steps: [`package`] opens the file (`.ged`, `.gdz` or `.zip`), [`encoding`] finds the
//! character set and decodes it, [`lines`] splits it into records and [`read`] translates
//! them into the app's model ([`crate::tree::exchange`]). The import then copies the
//! media files into a new tree and writes everything in one transaction.

pub mod dates;
pub mod encoding;
pub mod export;
pub mod html;
pub mod lines;
pub mod package;
pub mod read;
pub mod write;

use crate::error::AppResult;
use crate::tree::TreeFile;
use crate::tree::exchange::TreeData;
use crate::tree::media::{MediaKind, inspect_file};
use encoding::TextEncoding;
use package::{Found, Package};
use read::{NameExample, Parsed, ReadOptions, Warning, WarningKind};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

/// What the preview before the import shows (spec 8.1.1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    /// The GEDCOM version ("5.5.1", "7.0"), "" if the header does not say.
    pub version: String,
    /// The program that made the file, "" if the header does not say.
    pub program: String,
    /// The character set used for this preview.
    pub encoding: TextEncoding,
    /// The character set the app found by itself.
    pub detected_encoding: TextEncoding,
    /// Some characters could not be decoded with `encoding`.
    pub decode_errors: bool,
    pub people: usize,
    pub families: usize,
    pub sources: usize,
    pub repositories: usize,
    pub media: usize,
    /// Main names with two given names and no patronymic.
    pub patronymic_candidates: usize,
    /// Whether the box "the second name is the patronymic" starts ticked.
    pub patronymic_suggested: bool,
    pub patronymic_examples: Vec<NameExample>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    /// None: the one the app finds.
    #[serde(default)]
    pub encoding: Option<TextEncoding>,
    #[serde(default)]
    pub split_patronymic: bool,
    /// The language of labels written into the tree ("bg" or "en").
    #[serde(default)]
    pub language: String,
}

/// A media file that was not imported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingFile {
    pub file: String,
    /// An address on the internet (never downloaded).
    pub online: bool,
}

/// The report after the import (spec 8.1.1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub people: usize,
    pub families: usize,
    pub places: usize,
    pub sources: usize,
    pub repositories: usize,
    pub media: usize,
    pub missing_files: Vec<MissingFile>,
    pub warnings: Vec<Warning>,
    pub more_warnings: usize,
}

struct Loaded {
    package: Package,
    parsed: Parsed,
    detected: TextEncoding,
    used: TextEncoding,
    decode_errors: bool,
}

fn load(path: &Path, encoding: Option<TextEncoding>, options: ReadOptions) -> AppResult<Loaded> {
    let (package, bytes) = Package::open(path)?;
    let detected = encoding::detect(&bytes);
    let used = encoding.unwrap_or(detected);
    let (text, decode_errors) = encoding::decode(&bytes, used);
    drop(bytes);
    let (records, odd_lines) = lines::parse(&text);
    drop(text);
    let mut parsed = read::read(&records, options);
    let mut first = Vec::new();
    if decode_errors {
        first.push(Warning {
            kind: WarningKind::Decoding,
            line: None,
            text: String::new(),
        });
    }
    if let Some(&line) = odd_lines.first() {
        let mut numbers: Vec<String> = odd_lines.iter().take(10).map(usize::to_string).collect();
        if odd_lines.len() > 10 {
            numbers.push("…".into());
        }
        first.push(Warning {
            kind: WarningKind::Lines,
            line: Some(line),
            text: numbers.join(", "),
        });
    }
    parsed.warnings.splice(0..0, first);
    Ok(Loaded {
        package,
        parsed,
        detected,
        used,
        decode_errors,
    })
}

/// Reads a file for the preview before the import.
pub fn preview(path: &Path, encoding: Option<TextEncoding>) -> AppResult<ImportPreview> {
    let options = ReadOptions {
        split_patronymic: false,
        bulgarian: true,
    };
    let loaded = load(path, encoding, options)?;
    let parsed = &loaded.parsed;
    let records = |tag: &str| -> usize {
        // The reader adds sources for citations without a record; count the file's.
        match tag {
            "people" => parsed.data.people.len(),
            "families" => parsed.data.families.len(),
            "repositories" => parsed.data.repositories.len(),
            _ => parsed.data.sources.len(),
        }
    };
    Ok(ImportPreview {
        version: parsed.header.version.clone(),
        program: parsed.header.program.clone(),
        encoding: loaded.used,
        detected_encoding: loaded.detected,
        decode_errors: loaded.decode_errors,
        people: records("people"),
        families: records("families"),
        sources: records("sources"),
        repositories: records("repositories"),
        media: parsed.data.media.len(),
        patronymic_candidates: parsed.patronymics.candidates,
        patronymic_suggested: parsed.patronymics.suggested(),
        patronymic_examples: parsed.patronymics.examples.clone(),
    })
}

/// Imports a file into a new tree at `target` (which must not exist) and returns the
/// open tree. If anything fails, the new file is deleted.
pub fn import(
    path: &Path,
    target: &Path,
    options: &ImportOptions,
) -> AppResult<(TreeFile, ImportReport)> {
    let read_options = ReadOptions {
        split_patronymic: options.split_patronymic,
        bulgarian: options.language != "en",
    };
    let Loaded {
        mut package,
        mut parsed,
        ..
    } = load(path, options.encoding, read_options)?;
    let mut tree = TreeFile::create(target)?;
    match fill(&mut tree, &mut package, &mut parsed) {
        Ok(report) => Ok((tree, report)),
        Err(error) => {
            let _ = tree.close();
            let _ = fs::remove_file(target);
            Err(error)
        }
    }
}

fn fill(
    tree: &mut TreeFile,
    package: &mut Package,
    parsed: &mut Parsed,
) -> AppResult<ImportReport> {
    let mut keep = vec![false; parsed.data.media.len()];
    let mut missing_files = Vec::new();
    for (index, media_ref) in parsed.media_refs.iter().enumerate() {
        let found = package.find(&media_ref.file).unwrap_or(Found::Missing);
        let path = match found {
            Found::File(path) => path,
            Found::Online | Found::Missing => {
                missing_files.push(MissingFile {
                    file: media_ref.file.clone(),
                    online: found == Found::Online,
                });
                continue;
            }
        };
        let Ok(facts) = inspect_file(&path) else {
            missing_files.push(MissingFile {
                file: media_ref.file.clone(),
                online: false,
            });
            continue;
        };
        let file_id = tree.store_file(&path, &facts)?;
        let media = &mut parsed.data.media[index];
        media.file_id = file_id;
        // A "photo" that the app cannot read as a picture keeps the kind of its file.
        media.kind = match media_ref.kind {
            Some(MediaKind::Photo) if facts.picture.is_none() => facts.kind,
            Some(kind) => kind,
            None => facts.kind,
        };
        if media.file_name.is_empty() {
            media.file_name = crate::tree::media::file_name_of(&path);
        }
        keep[index] = true;
    }
    drop_media(&mut parsed.data, &keep);
    let counts = tree.write_data(&parsed.data)?;
    Ok(ImportReport {
        people: counts.people,
        families: counts.families,
        places: counts.places,
        sources: counts.sources,
        repositories: counts.repositories,
        media: counts.media,
        missing_files,
        warnings: parsed.warnings.clone(),
        more_warnings: parsed.more_warnings,
    })
}

/// Removes the media items whose files were not found, and every reference to them.
fn drop_media(data: &mut TreeData, keep: &[bool]) {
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
        for event in &mut person.events {
            remap(&mut event.media);
        }
        person.photo = person.photo.and_then(|photo| {
            new_index
                .get(photo.media)
                .copied()
                .flatten()
                .map(|media| crate::tree::exchange::XPhoto { media, ..photo })
        });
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
        keep.get(index - 1).copied().unwrap_or(false)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::people::Sex;
    use std::io::Write;
    use tempfile::TempDir;
    use zip::write::SimpleFileOptions;

    /// A small PNG (2×1 pixels).
    fn png() -> Vec<u8> {
        let mut bytes = Vec::new();
        image::RgbImage::new(2, 1)
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        bytes
    }

    const FAMILY: &str = "0 HEAD
1 SOUR TEST
2 NAME Тест
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Иван Петров /Иванов/
1 SEX M
1 BIRT
2 DATE 5 MAR 1890
2 PLAC Баня, Пловдив, България
1 OBJE
2 FILE снимки/иван.png
2 _PRIM Y
1 OBJE
2 FILE https://example.com/x.jpg
0 @I2@ INDI
1 NAME Мария Георгиева /Иванова/
1 SEX F
1 OBJE
2 FILE липсва.jpg
0 @I3@ INDI
1 NAME Петър /Иванов/
1 FAMC @F1@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 MARR
2 DATE ABT 1912
0 TRLR
";

    #[test]
    fn previews_and_imports_a_ged_with_photos() {
        let dir = TempDir::new().unwrap();
        let ged = dir.path().join("Ивановi.ged");
        fs::write(&ged, FAMILY).unwrap();
        fs::create_dir_all(dir.path().join("снимки")).unwrap();
        fs::write(dir.path().join("снимки").join("иван.png"), png()).unwrap();

        let preview = preview(&ged, None).unwrap();
        assert_eq!(preview.version, "5.5.1");
        assert_eq!(preview.program, "Тест");
        assert_eq!(preview.encoding, TextEncoding::Utf8);
        assert_eq!((preview.people, preview.families, preview.media), (3, 1, 3));
        assert_eq!(preview.patronymic_candidates, 2);
        assert!(preview.patronymic_suggested);

        let target = dir.path().join("out").join("Иванови.dzhins");
        let options = ImportOptions {
            encoding: None,
            split_patronymic: true,
            language: "bg".into(),
        };
        let (tree, report) = import(&ged, &target, &options).unwrap();
        assert_eq!(
            (report.people, report.families, report.places, report.media),
            (3, 1, 3, 1)
        );
        assert_eq!(
            report.missing_files,
            vec![
                MissingFile {
                    file: "https://example.com/x.jpg".into(),
                    online: true
                },
                MissingFile {
                    file: "липсва.jpg".into(),
                    online: false
                }
            ]
        );
        let people = tree.list_people().unwrap();
        let ivan = people.iter().find(|p| p.name.given == "Иван").unwrap();
        assert_eq!(ivan.name.patronymic, "Петров");
        assert_eq!(ivan.sex, Sex::Male);
        let photo = tree.profile_photo(ivan.id).unwrap().unwrap();
        // 2×1 picture: the square in the middle.
        assert_eq!(photo.crop.as_text(), "2500,0,5000,10000");
        assert!(!tree.has_changes());
        tree.close().unwrap();
        // The new tree opens like any other.
        TreeFile::open(&target).unwrap().close().unwrap();
    }

    #[test]
    fn imports_a_gedzip_and_refuses_an_existing_target() {
        let dir = TempDir::new().unwrap();
        let gdz = dir.path().join("пакет.gdz");
        let mut zip = zip::ZipWriter::new(fs::File::create(&gdz).unwrap());
        let ged = FAMILY.replace("снимки/иван.png", "media/%D0%B8%D0%B2%D0%B0%D0%BD.png");
        zip.start_file("gedcom.ged", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(ged.as_bytes()).unwrap();
        zip.start_file("media/иван.png", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(&png()).unwrap();
        zip.finish().unwrap();

        let target = dir.path().join("Пакет.dzhins");
        let options = ImportOptions {
            encoding: None,
            split_patronymic: false,
            language: "en".into(),
        };
        let (tree, report) = import(&gdz, &target, &options).unwrap();
        assert_eq!(report.media, 1);
        let people = tree.list_people().unwrap();
        assert!(people.iter().any(|p| p.name.given == "Иван Петров"));
        tree.close().unwrap();

        let error = import(&gdz, &target, &options).err().unwrap();
        assert_eq!(error.code, crate::error::ErrorCode::AlreadyExists);
        assert!(target.is_file(), "the existing tree stays");
    }

    #[test]
    fn a_wrong_encoding_is_reported_and_can_be_changed() {
        let dir = TempDir::new().unwrap();
        let ged = dir.path().join("cp1251.ged");
        let (bytes, _, _) = encoding_rs::WINDOWS_1251
            .encode("0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Иван /Петров/\n0 TRLR\n");
        fs::write(&ged, &bytes).unwrap();
        let wrong = preview(&ged, None).unwrap();
        assert_eq!(wrong.encoding, TextEncoding::Utf8);
        assert!(wrong.decode_errors);
        let right = preview(&ged, Some(TextEncoding::Windows1251)).unwrap();
        assert!(!right.decode_errors);
        assert_eq!(right.detected_encoding, TextEncoding::Utf8);
    }

    /// Imports every file in the folder `DZHINS_GEDCOM_SAMPLES` (e.g. the test files from
    /// gedcom.io, which are not in the repository) and prints the reports:
    /// `cargo test sample_files -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn sample_files() {
        let folder = std::env::var("DZHINS_GEDCOM_SAMPLES").expect("DZHINS_GEDCOM_SAMPLES");
        let out = TempDir::new().unwrap();
        let mut entries: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        entries.sort();
        for path in entries {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            let preview = match preview(&path, None) {
                Ok(preview) => preview,
                Err(error) => {
                    println!("{name}: {error}");
                    continue;
                }
            };
            let target = out.path().join(format!("{name}.dzhins"));
            let options = ImportOptions {
                encoding: None,
                split_patronymic: false,
                language: "en".into(),
            };
            let (tree, report) = import(&path, &target, &options).unwrap();
            println!(
                "{name}: {:?} {} people, {} families, {} places, {} sources, {} repositories, {} media; missing {:?}",
                preview.encoding,
                report.people,
                report.families,
                report.places,
                report.sources,
                report.repositories,
                report.media,
                report
                    .missing_files
                    .iter()
                    .map(|m| m.file.as_str())
                    .collect::<Vec<_>>()
            );
            for warning in &report.warnings {
                println!(
                    "    {:?} line {:?}: {}",
                    warning.kind, warning.line, warning.text
                );
            }
            for person in tree.list_people().unwrap() {
                let full = tree.get_person(person.id).unwrap();
                println!(
                    "    {:?} {:?} events {:?}",
                    person.name.given,
                    person.name.surname,
                    full.data
                        .events
                        .iter()
                        .map(|e| (
                            e.kind.as_str(),
                            e.custom_kind.as_str(),
                            e.date.as_ref().map(|d| format!("{d:?}"))
                        ))
                        .collect::<Vec<_>>()
                );
                if !full.data.note.is_empty() {
                    println!("      note: {}", full.data.note);
                }
            }
            // Export and import again: the same data (file ids and the formatting of
            // notes aside, spec 8.2.2).
            let comparable = |mut data: crate::tree::exchange::TreeData| {
                let plain = |note: &mut String| *note = html::to_text(note);
                for media in &mut data.media {
                    media.file_id = 0;
                    plain(&mut media.note);
                }
                for person in &mut data.people {
                    plain(&mut person.note);
                    person.events.iter_mut().for_each(|e| plain(&mut e.note));
                }
                for family in &mut data.families {
                    plain(&mut family.note);
                    family.events.iter_mut().for_each(|e| plain(&mut e.note));
                }
                data.sources.iter_mut().for_each(|s| plain(&mut s.note));
                data.repositories
                    .iter_mut()
                    .for_each(|r| plain(&mut r.note));
                data
            };
            let before = comparable(tree.read_data().unwrap());
            for (format, extension) in [
                (export::ExportFormat::Gedzip, "gdz"),
                (export::ExportFormat::Gedcom551Zip, "zip"),
            ] {
                let exported = out.path().join(format!("{name}.{extension}"));
                export::export(
                    &tree,
                    &exported,
                    &export::ExportOptions {
                        format,
                        living: export::LivingPeople::All,
                        notes: true,
                        sources: true,
                        media: true,
                        language: "en".into(),
                        branch: None,
                        people: None,
                    },
                )
                .unwrap();
                let again_path = out.path().join(format!("{name}.{extension}.dzhins"));
                let (again, report) = import(&exported, &again_path, &options).unwrap();
                let mut after = comparable(again.read_data().unwrap());
                assert_eq!(report.warnings, Vec::new(), "{name} {extension}");
                if format == export::ExportFormat::Gedcom551Zip {
                    for (one, two) in before.people.iter().zip(after.people.iter_mut()) {
                        if one.sex == Sex::Other {
                            two.sex = Sex::Other;
                        }
                    }
                }
                let (one, two) = (format!("{before:?}"), format!("{after:?}"));
                if one != two {
                    let at = one
                        .chars()
                        .zip(two.chars())
                        .take_while(|(a, b)| a == b)
                        .count();
                    let near = |text: &str| {
                        text.chars()
                            .skip(at.saturating_sub(150))
                            .take(300)
                            .collect::<String>()
                    };
                    println!(
                        "DIFF before: {}
DIFF after:  {}",
                        near(&one),
                        near(&two)
                    );
                }
                assert_eq!(before.people, after.people, "{name} {extension}");
                assert_eq!(before.families, after.families, "{name} {extension}");
                assert_eq!(before.sources, after.sources, "{name} {extension}");
                assert_eq!(
                    before.repositories, after.repositories,
                    "{name} {extension}"
                );
                assert_eq!(before.media, after.media, "{name} {extension}");
                again.close().unwrap();
                println!("    {extension}: the same after export and import");
            }
            tree.close().unwrap();
        }
    }

    #[test]
    fn drops_media_without_files_everywhere() {
        let mut data = TreeData::default();
        let media = |name: &str| crate::tree::exchange::XMedia {
            file_id: 1,
            kind: MediaKind::Photo,
            file_name: name.into(),
            title: String::new(),
            date: None,
            place: None,
            description: String::new(),
            note: String::new(),
        };
        data.media = vec![media("a"), media("b"), media("c")];
        data.people.push(crate::tree::exchange::XPerson {
            media: vec![0, 1, 2],
            photo: Some(crate::tree::exchange::XPhoto {
                media: 2,
                crop: None,
            }),
            ..Default::default()
        });
        drop_media(&mut data, &[false, true, true]);
        assert_eq!(
            data.media
                .iter()
                .map(|m| m.file_name.as_str())
                .collect::<Vec<_>>(),
            ["b", "c"]
        );
        assert_eq!(data.people[0].media, vec![0, 1]);
        assert_eq!(data.people[0].photo.unwrap().media, 1);
    }
}
