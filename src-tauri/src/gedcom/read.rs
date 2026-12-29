//! GEDCOM records → the app's model (spec 8.1.2).
//!
//! Everything the app has a place for is translated; the rest is not lost but written
//! into the record's note under "Данни от импорта" ("Imported data"). Media come back
//! as references to files (the `FILE` values); the caller finds and stores the files.

use super::dates;
use super::lines::Node;
use super::write::{CLAN_TYPE, CLANS_OMITTED, PROGRAM_ID, kind_label, registered_note};
use crate::tree::associations::AssociationRole;
use crate::tree::dates::DateValue;
use crate::tree::events::{EventKind, is_exact_day, is_time};
use crate::tree::exchange::{
    TreeData, XAssociation, XChild, XCitation, XEvent, XFamily, XMedia, XName, XPerson, XPhoto,
    XPlace, XRepository, XSource,
};
use crate::tree::families::{ChildRelation, ClanInherit, FamilyKind};
use crate::tree::media::{Crop, MediaKind};
use crate::tree::people::{NameFields, OtherNameKind, Sex};
use serde::Serialize;
use std::collections::HashMap;

/// At most this many warnings are kept; the rest are only counted.
pub const MAX_WARNINGS: usize = 300;

/// Technical tags with nothing in them for the user (change dates, record ids).
const IGNORED: &[&str] = &["CHAN", "CREA", "_UID", "UID", "RIN", "_UPD"];

/// Endings of patronymics: the second given name "looks like" one (spec 8.1.2).
const PATRONYMIC_ENDINGS: &[&str] = &[
    "ович", "евич", "овна", "евна", "ова", "ева", "ина", "ов", "ев", "ин", "ovich", "evich",
    "ovna", "evna", "ova", "eva", "ina", "ov", "ev", "in",
];

#[derive(Debug, Clone, Copy)]
pub struct ReadOptions {
    /// Two given names ("Иван Петров") become given name and patronymic.
    pub split_patronymic: bool,
    /// Labels written into the data (the "Imported data" heading, names of event
    /// types) in Bulgarian or English.
    pub bulgarian: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WarningKind {
    /// A date that is not understood, kept as free text.
    Date,
    /// A pointer to a record that is not in the file.
    Pointer,
    /// A couple with no partners and fewer than two children, not imported.
    Family,
    /// Top-level records the app does not import (the text is the tag and count).
    Record,
    /// Lines that do not follow the GEDCOM syntax (kept as part of the line before).
    Lines,
    /// Characters that could not be decoded.
    Decoding,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Warning {
    pub kind: WarningKind,
    /// Line number in the file, if it is about one line.
    pub line: Option<usize>,
    pub text: String,
}

/// A media file as the GEDCOM file names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaRef {
    pub file: String,
    /// The media type the file gives (`FORM`/`TYPE`, `MEDI`), if any.
    pub kind: Option<MediaKind>,
}

/// What the header says about the file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Header {
    pub version: String,
    pub program: String,
}

/// A name with two given names, a candidate for "the second is the patronymic".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameExample {
    pub given: String,
    pub patronymic: String,
    pub surname: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Patronymics {
    pub candidates: usize,
    pub looking_like: usize,
    pub examples: Vec<NameExample>,
}

impl Patronymics {
    /// The box is ticked when at least half of the second names look like patronymics.
    pub fn suggested(&self) -> bool {
        self.candidates > 0 && self.looking_like * 2 >= self.candidates
    }
}

#[derive(Debug, Default)]
pub struct Parsed {
    pub data: TreeData,
    /// One per item of `data.media`.
    pub media_refs: Vec<MediaRef>,
    pub header: Header,
    pub patronymics: Patronymics,
    pub warnings: Vec<Warning>,
    /// Warnings beyond [`MAX_WARNINGS`].
    pub more_warnings: usize,
}

impl Parsed {
    pub fn warn(&mut self, kind: WarningKind, line: Option<usize>, text: impl Into<String>) {
        if self.warnings.len() < MAX_WARNINGS {
            self.warnings.push(Warning {
                kind,
                line,
                text: text.into(),
            });
        } else {
            self.more_warnings += 1;
        }
    }
}

/// Translates the records of a GEDCOM file.
pub fn read(records: &[Node], options: ReadOptions) -> Parsed {
    let mut reader = Reader::new(records, options);
    reader.run();
    reader.out
}

struct Reader<'a> {
    options: ReadOptions,
    records: &'a [Node],
    people: HashMap<&'a str, usize>,
    families: HashMap<&'a str, usize>,
    sources: HashMap<&'a str, usize>,
    repositories: HashMap<&'a str, usize>,
    notes: HashMap<&'a str, &'a Node>,
    /// Records nobody can point to (no xref, or one used before), by line: still read.
    unnamed: HashMap<usize, usize>,
    /// Media items of each `OBJE` record (one per `FILE`).
    media_records: HashMap<&'a str, Vec<usize>>,
    /// Media items by file, so a file met in many records is one item.
    media_by_file: HashMap<String, usize>,
    /// Sources created from a citation text, by title.
    sources_by_title: HashMap<String, usize>,
    /// `PEDI` of each person in each family they are a child of.
    pedigrees: HashMap<(usize, &'a str), ChildRelation>,
    out: Parsed,
}

impl<'a> Reader<'a> {
    fn new(records: &'a [Node], options: ReadOptions) -> Self {
        Self {
            options,
            records,
            people: HashMap::new(),
            families: HashMap::new(),
            sources: HashMap::new(),
            repositories: HashMap::new(),
            notes: HashMap::new(),
            unnamed: HashMap::new(),
            media_records: HashMap::new(),
            media_by_file: HashMap::new(),
            sources_by_title: HashMap::new(),
            pedigrees: HashMap::new(),
            out: Parsed::default(),
        }
    }

    /// The index of a record read in the first pass.
    fn index_of(&self, map: &HashMap<&'a str, usize>, record: &Node) -> Option<usize> {
        match self.unnamed.get(&record.line) {
            Some(&index) => Some(index),
            None => record.xref.as_deref().and_then(|x| map.get(x)).copied(),
        }
    }

    fn label(&self, bg: &'static str, en: &'static str) -> &'static str {
        if self.options.bulgarian { bg } else { en }
    }

    fn run(&mut self) {
        let records = self.records;
        // Indices first, so records can point forward.
        let mut other: Vec<(String, usize)> = Vec::new();
        let [mut people, mut families, mut sources, mut repositories] = [0usize; 4];
        let unnamed = &mut self.unnamed;
        let mut index = |map: &mut HashMap<&'a str, usize>, count: &mut usize, record: &'a Node| {
            match record.xref.as_deref() {
                Some(xref) if !xref.is_empty() && !map.contains_key(xref) => {
                    map.insert(xref, *count);
                }
                _ => {
                    unnamed.insert(record.line, *count);
                }
            }
            *count += 1;
        };
        for record in records {
            let xref = record.xref.as_deref().unwrap_or("");
            match record.tag.as_str() {
                "INDI" => index(&mut self.people, &mut people, record),
                "FAM" => index(&mut self.families, &mut families, record),
                "SOUR" => index(&mut self.sources, &mut sources, record),
                "REPO" => index(&mut self.repositories, &mut repositories, record),
                "NOTE" | "SNOTE" => {
                    self.notes.insert(xref, record);
                }
                "HEAD" | "TRLR" | "OBJE" | "SUBM" | "SUBN" => {}
                tag => match other.iter_mut().find(|(seen, _)| seen == tag) {
                    Some((_, count)) => *count += 1,
                    None => other.push((tag.to_string(), 1)),
                },
            }
        }
        for (tag, count) in other {
            self.out
                .warn(WarningKind::Record, None, format!("{tag} ({count})"));
        }
        self.out.data.people = vec![XPerson::default(); people];
        self.out.data.families = vec![XFamily::default(); families];
        self.out.data.sources = vec![XSource::default(); sources];
        self.out.data.repositories = vec![XRepository::default(); repositories];

        for record in records {
            match record.tag.as_str() {
                "HEAD" => self.header(record),
                "OBJE" => {
                    let items = self.media_record(record);
                    if let Some(xref) = record.xref.as_deref() {
                        self.media_records.insert(xref, items);
                    }
                }
                _ => {}
            }
        }
        for record in records {
            if record.tag == "REPO" {
                self.repository(record);
            }
        }
        for record in records {
            if record.tag == "SOUR" {
                self.source(record);
            }
        }
        for record in records {
            if record.tag == "INDI" {
                self.person(record);
            }
        }
        for record in records {
            if record.tag == "FAM" {
                self.family(record);
            }
        }
        self.children_from_famc();
        self.omitted_clans();
        self.patronymics();
    }

    // -----------------------------------------------------------------------------
    // Header

    fn header(&mut self, head: &Node) {
        let gedc = head.child("GEDC");
        self.out.header.version = gedc.map_or("", |g| g.value_of("VERS")).trim().to_string();
        if let Some(source) = head.child("SOUR") {
            self.out.data.from_dzhins = source.value.trim() == PROGRAM_ID;
            let name = source.value_of("NAME").trim();
            let program = if name.is_empty() {
                source.value.trim()
            } else {
                name
            };
            let version = source.value_of("VERS").trim();
            self.out.header.program = [program, version]
                .into_iter()
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
        }
        // The note for the whole file is the note for the tree (spec 5.11).
        let notes: Vec<String> = head
            .children
            .iter()
            .filter(|child| matches!(child.tag.as_str(), "NOTE" | "SNOTE"))
            .map(|note| self.note_text(note))
            .collect();
        self.out.data.note = self.note_html(&notes, &[]);
    }

    // -----------------------------------------------------------------------------
    // Repositories and sources

    fn repository(&mut self, record: &'a Node) {
        let Some(index) = self.index_of(&self.repositories, record) else {
            return;
        };
        let mut notes = Vec::new();
        let mut unknown = Vec::new();
        let mut contacts = Vec::new();
        let mut repository = XRepository {
            name: record.value_of("NAME").trim().to_string(),
            ..XRepository::default()
        };
        for child in &record.children {
            match child.tag.as_str() {
                "NAME" => {}
                "ADDR" => repository.address = address(child),
                "PHON" | "EMAIL" | "FAX" | "WWW" => contacts.push(child.value.trim().to_string()),
                "NOTE" | "SNOTE" => notes.push(self.note_text(child)),
                tag if IGNORED.contains(&tag) => {}
                _ => unknown_lines(child, "", &mut unknown),
            }
        }
        if !contacts.is_empty() {
            let contacts = contacts.join("; ");
            repository.address = [repository.address.as_str(), contacts.as_str()]
                .into_iter()
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join("; ");
        }
        if repository.name.is_empty() {
            repository.name = self.label("(без име)", "(no name)").to_string();
        }
        repository.note = self.note_html(&notes, &unknown);
        self.out.data.repositories[index] = repository;
    }

    fn source(&mut self, record: &'a Node) {
        let Some(index) = self.index_of(&self.sources, record) else {
            return;
        };
        let mut notes = Vec::new();
        let mut unknown = Vec::new();
        let mut source = XSource::default();
        for child in &record.children {
            match child.tag.as_str() {
                "TITL" => source.title = one_line(&child.value),
                "ABBR" => {}
                "AUTH" => source.author = one_line(&child.value),
                "PUBL" => source.publication = one_line(&child.value),
                "REPO" => {
                    source.repository = match child.pointer() {
                        Some(pointer) => find(&self.repositories, &mut self.out, pointer, child),
                        None if !child.value.trim().is_empty() => {
                            Some(self.inline_repository(child.value.trim()))
                        }
                        None => None,
                    };
                    for detail in &child.children {
                        if detail.tag != "NOTE" {
                            unknown_lines(detail, "REPO", &mut unknown);
                        } else {
                            notes.push(self.note_text(detail));
                        }
                    }
                }
                "TEXT" => notes.push(format!(
                    "{}: {}",
                    self.label("Текст", "Text"),
                    child.value.trim()
                )),
                "NOTE" | "SNOTE" => notes.push(self.note_text(child)),
                "OBJE" => {
                    let items = self.media_of(child);
                    source.media.extend(items);
                }
                tag if IGNORED.contains(&tag) => {}
                _ => unknown_lines(child, "", &mut unknown),
            }
        }
        if source.title.is_empty() {
            source.title = one_line(record.value_of("ABBR"));
        }
        if source.title.is_empty() {
            source.title = self.label("(без заглавие)", "(no title)").to_string();
        }
        source.note = self.note_html(&notes, &unknown);
        self.out.data.sources[index] = source;
    }

    fn inline_repository(&mut self, name: &str) -> usize {
        let existing = self
            .out
            .data
            .repositories
            .iter()
            .position(|repository| repository.name == name);
        existing.unwrap_or_else(|| {
            self.out.data.repositories.push(XRepository {
                name: name.to_string(),
                ..XRepository::default()
            });
            self.out.data.repositories.len() - 1
        })
    }

    /// A citation (`SOUR` under a record). A `SOUR` with text instead of a pointer
    /// creates a source with that title (spec 8.1.2).
    fn citation(&mut self, node: &'a Node) -> Option<XCitation> {
        let source = match node.pointer() {
            Some(pointer) => find(&self.sources, &mut self.out, pointer, node)?,
            None => {
                let text = node.value.trim();
                if text.is_empty() || text == "@VOID@" {
                    return None;
                }
                let title = one_line(text.lines().next().unwrap_or(text));
                match self.sources_by_title.get(&title) {
                    Some(&index) => index,
                    None => {
                        let rest: Vec<&str> = text.lines().skip(1).collect();
                        let note = if rest.is_empty() {
                            String::new()
                        } else {
                            text_to_html(&rest.join("\n"))
                        };
                        self.out.data.sources.push(XSource {
                            title: title.clone(),
                            note,
                            ..XSource::default()
                        });
                        let index = self.out.data.sources.len() - 1;
                        self.sources_by_title.insert(title, index);
                        index
                    }
                }
            }
        };
        let mut citation = XCitation {
            source,
            ..XCitation::default()
        };
        let mut notes = Vec::new();
        for child in &node.children {
            match child.tag.as_str() {
                "PAGE" => citation.page = one_line(&child.value),
                "QUAY" => {
                    citation.reliability = child.value.trim().parse().ok().filter(|q| *q <= 3)
                }
                "DATA" => {
                    for data in &child.children {
                        match data.tag.as_str() {
                            "DATE" => citation.date = self.date(data),
                            "TEXT" => notes.push(data.value.trim().to_string()),
                            _ => unknown_lines(data, "DATA", &mut notes),
                        }
                    }
                }
                // GEDCOM 5.5: the date of the citation directly under it.
                "DATE" => citation.date = self.date(child),
                "TEXT" => notes.push(child.value.trim().to_string()),
                "NOTE" | "SNOTE" => notes.push(self.note_text(child)),
                "OBJE" => {
                    // Media of a citation go to its source (spec 5.9).
                    let items = self.media_of(child);
                    self.out.data.sources[source].media.extend(items);
                }
                tag if IGNORED.contains(&tag) => {}
                _ => unknown_lines(child, "", &mut notes),
            }
        }
        citation.note = notes
            .iter()
            .map(|note| note.trim())
            .filter(|note| !note.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        Some(citation)
    }

    // -----------------------------------------------------------------------------
    // People

    fn person(&mut self, record: &'a Node) {
        let Some(index) = self.index_of(&self.people, record) else {
            return;
        };
        let mut person = XPerson::default();
        let mut notes = Vec::new();
        let mut unknown = Vec::new();
        let mut first_name = true;
        let mut birth_names: Vec<String> = Vec::new();
        for child in &record.children {
            match child.tag.as_str() {
                "NAME" => {
                    let names = self.names(child, &mut unknown);
                    for (position, (kind, name, date, citations)) in names.into_iter().enumerate() {
                        if first_name && position == 0 {
                            person.name = name;
                            person.name_citations = citations;
                            first_name = false;
                        } else if kind == OtherNameKind::Birth
                            && date.is_none()
                            && citations.is_empty()
                            && is_birth_surname_of(&name, &person.name)
                        {
                            // The main name with another surname: the surname by birth
                            // (this is how the export writes it, spec 8.2.2).
                            person.name.birth_surname = name.surname;
                        } else {
                            if kind == OtherNameKind::Birth && !name.surname.is_empty() {
                                birth_names.push(name.surname.clone());
                            }
                            person.other_names.push(XName {
                                kind,
                                name,
                                date,
                                citations,
                            });
                        }
                    }
                }
                "SEX" => {
                    person.sex = match child.value.trim().to_uppercase().as_str() {
                        "M" => Sex::Male,
                        "F" => Sex::Female,
                        "X" => Sex::Other,
                        _ => Sex::Unknown,
                    }
                }
                "FAMC" => {
                    if let Some(family) = child.pointer() {
                        let relation = child
                            .child("PEDI")
                            .map_or(ChildRelation::Biological, |pedi| relation(&pedi.value));
                        if let Some((key, _)) = self.families.get_key_value(family) {
                            self.pedigrees.insert((index, key), relation);
                        }
                    }
                    for detail in &child.children {
                        if !matches!(detail.tag.as_str(), "PEDI" | "STAT" | "_FREL" | "_MREL") {
                            unknown_lines(detail, "FAMC", &mut unknown);
                        }
                    }
                }
                "FAMS" => {}
                "ASSO" => {
                    let associate = child
                        .pointer()
                        .and_then(|p| find(&self.people, &mut self.out, p, child));
                    if let Some(associate) = associate
                        && associate != index
                    {
                        let (role, custom_role) = association_role(child);
                        person.associations.push(XAssociation {
                            associate,
                            role,
                            custom_role,
                        });
                    }
                }
                "NOTE" | "SNOTE" => notes.push(self.note_text(child)),
                "SOUR" => {
                    if let Some(citation) = self.citation(child) {
                        person.citations.push(citation);
                    }
                }
                "OBJE" => {
                    let items = self.media_of(child);
                    if person.photo.is_none() && is_primary(child) {
                        let crop = Crop::parse(child.value_of("_CROP")).ok();
                        person.photo = items.first().map(|&media| XPhoto { media, crop });
                    }
                    person.media.extend(items);
                }
                "_PHOTO" => {
                    let items = self.media_of(child);
                    if person.photo.is_none() {
                        person.photo = items.first().map(|&media| XPhoto { media, crop: None });
                    }
                    person.media.extend(items);
                }
                "_CLANS" if child.value.trim() == CLANS_OMITTED => person.clans_omitted = true,
                "FACT" if is_clan(child) => {
                    person.clans.push(one_line(&child.value));
                    for detail in &child.children {
                        if detail.tag != "TYPE" && !IGNORED.contains(&detail.tag.as_str()) {
                            unknown_lines(detail, "FACT", &mut unknown);
                        }
                    }
                }
                tag if IGNORED.contains(&tag) => {}
                tag => match person_event(tag) {
                    Some(kind) => {
                        let event = self.event(child, kind, false);
                        person.events.push(event);
                    }
                    None => unknown_lines(child, "", &mut unknown),
                },
            }
        }
        // A woman's surname by birth comes from her birth (maiden) name (spec 8.1.2).
        if person.sex == Sex::Female
            && person.name.birth_surname.is_empty()
            && let Some(surname) = birth_names.first()
            && *surname != person.name.surname
        {
            person.name.birth_surname = surname.clone();
        }
        person.note = self.note_html(&notes, &unknown);
        self.out.data.people[index] = person;
    }

    /// A `NAME` and the names inside it (`_MARNM`, `ROMN`, `FONE`, `_AKA`): the first is
    /// the name itself, with the kind from its `TYPE`.
    fn names(
        &mut self,
        node: &'a Node,
        unknown: &mut Vec<String>,
    ) -> Vec<(OtherNameKind, NameFields, Option<DateValue>, Vec<XCitation>)> {
        let kind = node.child("TYPE").map_or(OtherNameKind::Other, |typed| {
            name_kind(&typed.value, typed.value_of("PHRASE"))
        });
        let mut name = name_fields(node);
        let mut date = None;
        let mut citations = Vec::new();
        let mut more = Vec::new();
        for child in &node.children {
            match child.tag.as_str() {
                "GIVN" | "SURN" | "NPFX" | "NSFX" | "NICK" | "SPFX" | "TYPE" | "_PATR" => {}
                "_DATE" | "DATE" => date = self.date(child),
                "_MARNM" | "_MARRIED" => {
                    let married = NameFields {
                        given: name.given.clone(),
                        patronymic: name.patronymic.clone(),
                        surname: child.value.trim().replace('/', ""),
                        ..NameFields::default()
                    };
                    more.push((OtherNameKind::Married, married, None, Vec::new()));
                }
                "ROMN" | "FONE" | "TRAN" => {
                    let kind = if child.tag == "FONE" {
                        OtherNameKind::Other
                    } else {
                        OtherNameKind::Latin
                    };
                    more.push((kind, name_fields(child), None, Vec::new()));
                }
                "_AKA" | "_ALIA" => {
                    more.push((OtherNameKind::Alias, name_fields(child), None, Vec::new()))
                }
                "SOUR" => {
                    if let Some(citation) = self.citation(child) {
                        citations.push(citation);
                    }
                }
                "NOTE" | "SNOTE" => {
                    let text = self.note_text(child);
                    unknown.push(format!("NAME › NOTE {}", text.trim()));
                }
                tag if IGNORED.contains(&tag) => {}
                _ => unknown_lines(child, "NAME", unknown),
            }
        }
        if name.given.is_empty() && name.surname.is_empty() && node.value.trim().is_empty() {
            name = NameFields::default();
        }
        let mut names = vec![(kind, name, date, citations)];
        names.extend(more);
        names
    }

    // -----------------------------------------------------------------------------
    // Families

    fn family(&mut self, record: &'a Node) {
        let Some(index) = self.index_of(&self.families, record) else {
            return;
        };
        // The key the children's FAMC use ("" for a couple nobody can point to).
        let xref: &'a str = record
            .xref
            .as_deref()
            .and_then(|x| self.families.get_key_value(x))
            .filter(|&(_, &at)| at == index)
            .map_or("", |(&key, _)| key);
        let mut family = XFamily::default();
        let mut notes = Vec::new();
        let mut unknown = Vec::new();
        // The events, and whether TYPE says which marriage it is.
        let mut events: Vec<(XEvent, bool)> = Vec::new();
        let mut kind = None;
        for child in &record.children {
            match child.tag.as_str() {
                "_TYPE" => {
                    kind = match child.value.trim().to_uppercase().as_str() {
                        "MARRIAGE" => Some(FamilyKind::Marriage),
                        "CIVIL_UNION" => Some(FamilyKind::CivilUnion),
                        "COHABITATION" => Some(FamilyKind::Cohabitation),
                        "UNKNOWN" => Some(FamilyKind::Unknown),
                        _ => {
                            unknown_lines(child, "", &mut unknown);
                            None
                        }
                    }
                }
                "HUSB" | "WIFE" => {
                    let partner = child
                        .pointer()
                        .and_then(|p| find(&self.people, &mut self.out, p, child));
                    if child.tag == "HUSB" && family.partner1.is_none() {
                        family.partner1 = partner;
                    } else if family.partner2.is_none() {
                        family.partner2 = partner;
                    } else if family.partner1.is_none() {
                        family.partner1 = partner;
                    }
                }
                "CHIL" => {
                    let Some(person) = child
                        .pointer()
                        .and_then(|p| find(&self.people, &mut self.out, p, child))
                    else {
                        continue;
                    };
                    let pedigree = self
                        .pedigrees
                        .get(&(person, xref))
                        .copied()
                        .unwrap_or(ChildRelation::Biological);
                    let father = child
                        .child("_FREL")
                        .map_or(pedigree, |r| relation(&r.value));
                    let mother = child
                        .child("_MREL")
                        .map_or(pedigree, |r| relation(&r.value));
                    family.children.push(XChild {
                        person,
                        relation1: father,
                        relation2: mother,
                        inherit1: clan_inherit(child, "_FCLAN"),
                        inherit2: clan_inherit(child, "_MCLAN"),
                    });
                }
                "NOTE" | "SNOTE" => notes.push(self.note_text(child)),
                "SOUR" => {
                    if let Some(citation) = self.citation(child) {
                        family.citations.push(citation);
                    }
                }
                "OBJE" => {
                    let items = self.media_of(child);
                    family.media.extend(items);
                }
                tag if IGNORED.contains(&tag) => {}
                tag => match family_event(tag, child.value_of("TYPE")) {
                    Some(kind) => {
                        let head = child.value_of("TYPE").split(';').next();
                        let marked = head.is_some_and(is_marriage_marker);
                        events.push((self.event(child, kind, true), marked));
                    }
                    None => unknown_lines(child, "", &mut unknown),
                },
            }
        }
        family.events = fold_marriages(events);
        if family.events.iter().any(|event| {
            matches!(
                event.kind,
                EventKind::ChurchMarriage | EventKind::CivilMarriage
            )
        }) {
            family.kind = FamilyKind::Marriage;
        }
        if let Some(kind) = kind {
            family.kind = kind;
        }
        if family.partner1.is_none() && family.partner2.is_none() && family.children.len() < 2 {
            self.out
                .warn(WarningKind::Family, Some(record.line), xref.to_string());
        }
        family.note = self.note_html(&notes, &unknown);
        self.out.data.families[index] = family;
    }

    /// A person whose `FAMC` names a family that does not list them as a child.
    fn children_from_famc(&mut self) {
        let mut missing: Vec<(usize, usize, ChildRelation)> = Vec::new();
        for (&(person, family_xref), &relation) in &self.pedigrees {
            let Some(&family) = self.families.get(family_xref) else {
                continue;
            };
            let listed = self.out.data.families[family]
                .children
                .iter()
                .any(|child| child.person == person);
            if !listed {
                missing.push((family, person, relation));
            }
        }
        missing.sort_unstable_by_key(|&(family, person, _)| (family, person));
        for (family, person, relation) in missing {
            self.out.data.families[family].children.push(XChild {
                person,
                relation1: relation,
                relation2: relation,
                inherit1: ClanInherit::Auto,
                inherit2: ClanInherit::Auto,
            });
        }
    }

    /// Dzhins left out the clans of some people (`_CLANS OMITTED`): what the file does
    /// not say must not be guessed, so they inherit none (spec 8.1.2).
    fn omitted_clans(&mut self) {
        let data = &mut self.out.data;
        if !data.from_dzhins {
            return;
        }
        let people = &data.people;
        for family in &mut data.families {
            let father =
                |partner: Option<usize>| partner.is_some_and(|p| people[p].sex == Sex::Male);
            let fathers = [father(family.partner1), father(family.partner2)];
            for child in &mut family.children {
                if !people[child.person].clans_omitted {
                    continue;
                }
                if fathers[0] && child.inherit1.inherits(child.relation1) {
                    child.inherit1 = ClanInherit::Off;
                }
                if fathers[1] && child.inherit2.inherits(child.relation2) {
                    child.inherit2 = ClanInherit::Off;
                }
            }
        }
    }

    // -----------------------------------------------------------------------------
    // Events

    fn event(&mut self, node: &'a Node, kind: Kind, couple: bool) -> XEvent {
        let typed = node.value_of("TYPE").trim();
        let value = node.value.trim();
        let mut description: Vec<String> = Vec::new();
        if !value.is_empty() && !value.eq_ignore_ascii_case("Y") {
            description.push(value.to_string());
        }
        // Whether TYPE says what the event is rather than describing it.
        let mut type_is_kind = true;
        let (kind, custom_kind) = match kind {
            Kind::Known(kind @ (EventKind::CivilMarriage | EventKind::ChurchMarriage)) => {
                // "Civil" or "Religious", then the description after ";" (spec 8.2.2).
                let (head, tail) = typed
                    .split_once(';')
                    .map_or((typed, ""), |(head, tail)| (head.trim(), tail.trim()));
                if is_marriage_marker(head) {
                    description.push(tail.to_string());
                } else {
                    description.push(typed.to_string());
                }
                (kind, String::new())
            }
            Kind::Known(kind) => {
                type_is_kind = false;
                (kind, String::new())
            }
            Kind::Named(bg, en) => (EventKind::Other, self.label(bg, en).to_string()),
            // An EVEN named like one of the app's kinds is that kind.
            Kind::Typed => match kind_by_name(typed, couple) {
                Some(kind) => (kind, String::new()),
                None if typed.is_empty() => (
                    EventKind::Other,
                    node.tag.trim_start_matches('_').to_string(),
                ),
                None => (EventKind::Other, typed.to_string()),
            },
        };
        let mut event = XEvent::new(kind);
        event.custom_kind = custom_kind;
        let mut notes = Vec::new();
        let mut unknown = Vec::new();
        for child in &node.children {
            match child.tag.as_str() {
                "TYPE" => {
                    if !type_is_kind && !child.value.trim().is_empty() {
                        description.push(child.value.trim().to_string());
                    }
                }
                "DATE" => {
                    event.date = self.date(child);
                    event.time = None;
                    if let Some(node) = child.child("TIME") {
                        event.time =
                            time(&node.value).filter(|_| is_exact_day(event.date.as_ref()));
                        if event.time.is_none() {
                            unknown_lines(node, "DATE", &mut unknown);
                        }
                    }
                }
                "_REGDATE" if kind == EventKind::Birth && event.registered.is_none() => {
                    event.registered = self.date(child);
                }
                "PLAC" => event.place = self.place(child, &mut unknown),
                "ADDR" => {
                    let address = address(child);
                    if !address.is_empty() {
                        description.push(address);
                    }
                }
                "CAUS" => description.push(child.value.trim().to_string()),
                "NOTE" | "SNOTE" => notes.push(self.note_text(child)),
                "SOUR" => {
                    if let Some(citation) = self.citation(child) {
                        event.citations.push(citation);
                    }
                }
                "OBJE" => {
                    let items = self.media_of(child);
                    event.media.extend(items);
                }
                tag if IGNORED.contains(&tag) => {}
                _ => unknown_lines(child, "", &mut unknown),
            }
        }
        event.description = description
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("; ");
        // The export says it in a note too: not the user's (spec 8.2.2).
        if let Some(date) = &event.registered {
            let generated = [true, false].map(|bulgarian| registered_note(date, bulgarian));
            if let Some(at) = notes
                .iter()
                .rposition(|note| generated.iter().any(|text| text == note.trim()))
            {
                notes.remove(at);
            }
        }
        event.note = self.note_html(&notes, &unknown);
        event
    }

    fn date(&mut self, node: &Node) -> Option<DateValue> {
        let value = node.value.trim();
        let phrase = node.value_of("PHRASE").trim();
        if value.is_empty() {
            return (!phrase.is_empty()).then(|| text_date(phrase));
        }
        match dates::parse(value) {
            Some(date) => Some(date),
            None => {
                let text = value.trim_start_matches('(').trim_end_matches(')').trim();
                if !value.starts_with('(') {
                    self.out.warn(WarningKind::Date, Some(node.line), value);
                }
                Some(text_date(if phrase.is_empty() { text } else { phrase }))
            }
        }
    }

    fn place(&mut self, node: &Node, unknown: &mut Vec<String>) -> Option<XPlace> {
        let path = node.value.trim();
        let mut place = XPlace {
            path: path.to_string(),
            ..XPlace::default()
        };
        for child in &node.children {
            match child.tag.as_str() {
                "MAP" => {
                    place.latitude = coordinate(child.value_of("LATI"), 'N', 'S');
                    place.longitude = coordinate(child.value_of("LONG"), 'E', 'W');
                }
                "FORM" | "TRAN" | "ROMN" | "FONE" => {}
                _ => unknown_lines(child, "PLAC", unknown),
            }
        }
        if place.latitude.is_none() || place.longitude.is_none() {
            place.latitude = None;
            place.longitude = None;
        }
        (!path.is_empty()).then_some(place)
    }

    // -----------------------------------------------------------------------------
    // Media

    /// The media items of an `OBJE` record, one per `FILE`.
    fn media_record(&mut self, record: &Node) -> Vec<usize> {
        self.media_items(record)
    }

    /// The media items an `OBJE` (or `_PHOTO`) under a record points to or contains.
    fn media_of(&mut self, node: &Node) -> Vec<usize> {
        match node.pointer() {
            Some(pointer) => match self.media_records.get(pointer) {
                Some(items) => items.clone(),
                None => {
                    self.out
                        .warn(WarningKind::Pointer, Some(node.line), pointer);
                    Vec::new()
                }
            },
            None => self.media_items(node),
        }
    }

    fn media_items(&mut self, node: &Node) -> Vec<usize> {
        let outer_title = node.value_of("TITL").trim().to_string();
        let outer_kind = media_kind(node.child("FORM"));
        let mut items = Vec::new();
        let mut notes = Vec::new();
        for child in &node.children {
            if matches!(child.tag.as_str(), "NOTE" | "SNOTE") {
                notes.push(self.note_text(child));
            }
        }
        let date = match node.child("DATE").or_else(|| node.child("_DATE")) {
            Some(date) => self.date(date),
            None => None,
        };
        let mut ignored = Vec::new();
        let place = node
            .child("_PLACE")
            .or_else(|| node.child("_PLAC"))
            .and_then(|place| self.place(place, &mut ignored));
        let description = one_line(
            node.child("_DESC")
                .or_else(|| node.child("_DESCRIPTION"))
                .map_or("", |d| d.value.as_str()),
        );
        for file in node.children_with("FILE") {
            let path = file.value.trim();
            if path.is_empty() {
                continue;
            }
            let key = path.replace('\\', "/").to_lowercase();
            if let Some(&index) = self.media_by_file.get(&key) {
                items.push(index);
                continue;
            }
            let title = match file.value_of("TITL").trim() {
                "" => outer_title.clone(),
                title => title.to_string(),
            };
            let kind = media_kind(file.child("FORM")).or(outer_kind);
            self.out.data.media.push(XMedia {
                file_id: 0,
                kind: kind.unwrap_or(MediaKind::Other),
                // GEDCOM 7 paths are URIs ("media/%D0%91…").
                file_name: percent_decode(&file_name_of(path)),
                title,
                date: date.clone(),
                place: place.clone(),
                description: description.clone(),
                note: self.note_html(&notes, &[]),
            });
            self.out.media_refs.push(MediaRef {
                file: path.to_string(),
                kind,
            });
            let index = self.out.data.media.len() - 1;
            self.media_by_file.insert(key, index);
            items.push(index);
        }
        items
    }

    // -----------------------------------------------------------------------------
    // Notes and helpers

    /// The text of a `NOTE`: its value, or the record it points to.
    fn note_text(&mut self, node: &Node) -> String {
        match node.pointer() {
            Some(pointer) => match self.notes.get(pointer) {
                Some(record) => record.value.clone(),
                None => {
                    self.out
                        .warn(WarningKind::Pointer, Some(node.line), pointer);
                    String::new()
                }
            },
            None if node.value.trim() == "@VOID@" => String::new(),
            None => node.value.clone(),
        }
    }

    /// The note of a record: its notes by paragraphs, then the data the app has no
    /// place for (spec 8.1.2).
    fn note_html(&self, notes: &[String], unknown: &[String]) -> String {
        let mut html: String = notes
            .iter()
            .filter(|note| !note.trim().is_empty())
            .map(|note| text_to_html(note))
            .collect::<Vec<_>>()
            .join("");
        if !unknown.is_empty() {
            html.push_str(&format!(
                "<p><strong>{}</strong></p><p>{}</p>",
                self.label("Данни от импорта", "Imported data"),
                unknown
                    .iter()
                    .map(|line| escape(line))
                    .collect::<Vec<_>>()
                    .join("<br>")
            ));
        }
        html
    }

    /// Main names with two given names and no patronymic (spec 8.1.2); split them if
    /// the options say so.
    fn patronymics(&mut self) {
        let mut info = Patronymics::default();
        for person in &mut self.out.data.people {
            let name = &mut person.name;
            if !name.patronymic.is_empty() {
                continue;
            }
            let words: Vec<&str> = name.given.split_whitespace().collect();
            let [first, second] = words[..] else {
                continue;
            };
            info.candidates += 1;
            let lower = second.to_lowercase();
            if PATRONYMIC_ENDINGS
                .iter()
                .any(|ending| lower.ends_with(ending))
            {
                info.looking_like += 1;
            }
            if info.examples.len() < 5 {
                info.examples.push(NameExample {
                    given: first.to_string(),
                    patronymic: second.to_string(),
                    surname: name.surname.clone(),
                });
            }
            if self.options.split_patronymic {
                let (first, second) = (first.to_string(), second.to_string());
                name.given = first;
                name.patronymic = second;
            }
        }
        self.out.patronymics = info;
    }
}

/// The record a pointer names; a warning if it is not in the file.
/// The role of an `ASSO`: `RELA` (5.5.1) or `ROLE` with its `PHRASE` (7.0), in
/// English or Bulgarian; anything else is an own role (spec 8.2.2).
fn association_role(node: &Node) -> (AssociationRole, String) {
    let role = node.value_of("ROLE").trim().to_uppercase();
    let phrase = node
        .children
        .iter()
        .find(|child| child.tag == "ROLE")
        .map(|child| child.value_of("PHRASE").trim().to_string())
        .unwrap_or_default();
    match role.as_str() {
        "GODP" => return (AssociationRole::Godparent, String::new()),
        "WITN" => return (AssociationRole::Witness, String::new()),
        "FRIEND" => return (AssociationRole::Friend, String::new()),
        _ => {}
    }
    let rela = node.value_of("RELA").trim();
    let text = if !rela.is_empty() {
        rela.to_string()
    } else if !phrase.is_empty() {
        phrase
    } else {
        match role.as_str() {
            "CLERGY" => "Clergy".into(),
            "OFFICIATOR" => "Officiator".into(),
            "NGHBR" => "Neighbour".into(),
            "OTHER" => String::new(),
            other => other.to_string(),
        }
    };
    let lower = text.to_lowercase();
    let known = [
        (
            AssociationRole::Godparent,
            &[
                "godparent",
                "godfather",
                "godmother",
                "кръстник",
                "кръстница",
            ][..],
        ),
        (
            AssociationRole::Kum,
            &["kum", "kuma", "кум", "кума", "best man", "wedding sponsor"][..],
        ),
        (
            AssociationRole::Witness,
            &["witness", "свидетел", "свидетелка"][..],
        ),
        (
            AssociationRole::Guardian,
            &["guardian", "настойник", "настойница"][..],
        ),
        (
            AssociationRole::Friend,
            &["friend", "приятел", "приятелка"][..],
        ),
    ];
    for (role, words) in known {
        if words.contains(&lower.as_str()) {
            return (role, String::new());
        }
    }
    (AssociationRole::Other, text)
}

fn find(
    index: &HashMap<&str, usize>,
    out: &mut Parsed,
    pointer: &str,
    node: &Node,
) -> Option<usize> {
    match index.get(pointer) {
        Some(&found) => Some(found),
        None => {
            out.warn(WarningKind::Pointer, Some(node.line), pointer);
            None
        }
    }
}

/// How an event tag becomes an event of the app.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Known(EventKind),
    /// "Other" with a name for the tag (Bulgarian, English).
    Named(&'static str, &'static str),
    /// "Other" with the name from `TYPE` (or the tag).
    Typed,
}

/// Whether a `FACT` is a clan (spec 8.1.2).
fn is_clan(node: &Node) -> bool {
    !node.value.trim().is_empty()
        && node.value_of("TYPE").trim().to_lowercase() == CLAN_TYPE.to_lowercase()
}

/// "Inherits the clan" of a child and one parent; anything but yes or no is automatic.
fn clan_inherit(child: &Node, tag: &str) -> ClanInherit {
    match child.value_of(tag).trim() {
        "Y" => ClanInherit::On,
        "N" => ClanInherit::Off,
        _ => ClanInherit::Auto,
    }
}

fn person_event(tag: &str) -> Option<Kind> {
    use EventKind as E;
    Some(match tag {
        "BIRT" => Kind::Known(E::Birth),
        "CHR" | "BAPM" => Kind::Known(E::Baptism),
        "DEAT" => Kind::Known(E::Death),
        "BURI" | "CREM" => Kind::Known(E::Burial),
        "EDUC" => Kind::Known(E::Education),
        "OCCU" => Kind::Known(E::Occupation),
        "RESI" => Kind::Known(E::Residence),
        "EMIG" | "IMMI" => Kind::Known(E::Migration),
        "_MILT" | "MILI" | "_MILI" | "_MIL" => Kind::Known(E::Military),
        "RELI" => Kind::Known(E::Religion),
        "_AWARD" | "AWAR" | "_AWAR" => Kind::Known(E::Award),
        "EVEN" | "FACT" => Kind::Typed,
        "ADOP" => Kind::Named("Осиновяване", "Adoption"),
        "BARM" => Kind::Named("Бар мицва", "Bar mitzvah"),
        "BASM" => Kind::Named("Бат мицва", "Bat mitzvah"),
        "BLES" => Kind::Named("Благословия", "Blessing"),
        "CHRA" => Kind::Named("Кръщене като възрастен", "Adult christening"),
        "CONF" => Kind::Named("Миропомазване", "Confirmation"),
        "FCOM" => Kind::Named("Първо причастие", "First communion"),
        "ORDN" => Kind::Named("Ръкополагане", "Ordination"),
        "NATU" => Kind::Named("Натурализация", "Naturalization"),
        "CENS" => Kind::Named("Преброяване", "Census"),
        "PROB" => Kind::Named("Утвърждаване на завещание", "Probate"),
        "WILL" => Kind::Named("Завещание", "Will"),
        "GRAD" => Kind::Named("Дипломиране", "Graduation"),
        "RETI" => Kind::Named("Пенсиониране", "Retirement"),
        "CAST" => Kind::Named("Каста", "Caste"),
        "DSCR" => Kind::Named("Външен вид", "Physical description"),
        "IDNO" => Kind::Named("Идентификационен номер", "Identification number"),
        "NATI" => Kind::Named("Националност", "Nationality"),
        "NCHI" => Kind::Named("Брой деца", "Number of children"),
        "NMR" => Kind::Named("Брой бракове", "Number of marriages"),
        "PROP" => Kind::Named("Имущество", "Property"),
        "SSN" => Kind::Named("Осигурителен номер", "Social security number"),
        "TITL" => Kind::Named("Титла", "Title"),
        "_DEG" => Kind::Named("Научна степен", "Degree"),
        "_ELEC" => Kind::Named("Избиране", "Election"),
        "_EMPLOY" => Kind::Named("Работа", "Employment"),
        "_EXCM" => Kind::Named("Отлъчване", "Excommunication"),
        "_FUN" => Kind::Named("Опело", "Funeral"),
        "_MDCL" => Kind::Named("Здраве", "Medical"),
        "_ORDI" => Kind::Named("Ръкополагане", "Ordinance"),
        _ => return None,
    })
}

fn family_event(tag: &str, typed: &str) -> Option<Kind> {
    use EventKind as E;
    Some(match tag {
        "ENGA" => Kind::Known(E::Engagement),
        "MARR" => {
            let head = typed.split(';').next().unwrap_or("").trim().to_lowercase();
            if head.contains("civil") || head.contains("граждан") {
                Kind::Known(E::CivilMarriage)
            } else {
                Kind::Known(E::ChurchMarriage)
            }
        }
        "DIV" | "ANUL" => Kind::Known(E::Divorce),
        "DIVF" | "_SEPR" | "_SEP" => Kind::Known(E::Separation),
        "MARB" => Kind::Named("Оповестяване на брак", "Marriage banns"),
        "MARC" => Kind::Named("Брачен договор", "Marriage contract"),
        "MARL" => Kind::Named("Разрешение за брак", "Marriage license"),
        "MARS" => Kind::Named("Брачно споразумение", "Marriage settlement"),
        "CENS" => Kind::Named("Преброяване", "Census"),
        "RESI" => Kind::Named("Местоживеене", "Residence"),
        "NCHI" => Kind::Named("Брой деца", "Number of children"),
        "EVEN" | "FACT" => Kind::Typed,
        _ => return None,
    })
}

/// The parts of a `NAME` (or `ROMN`/`FONE`/`_AKA`): "Иван /Петров/" with `GIVN`, `SURN`,
/// `NPFX`, `NSFX`, `NICK`, `SPFX` and `_PATR`.
fn name_fields(node: &Node) -> NameFields {
    let value = node.value.trim();
    let (given, surname, suffix) = match value.split_once('/') {
        Some((before, rest)) => match rest.split_once('/') {
            Some((surname, after)) => (before.trim(), surname.trim(), after.trim()),
            None => (before.trim(), rest.trim(), ""),
        },
        None => (value, "", ""),
    };
    let sub = |tag: &str| node.value_of(tag).trim().to_string();
    let prefix = sub("NPFX");
    let patronymic = sub("_PATR");
    let mut given = match sub("GIVN") {
        found if !found.is_empty() => found,
        _ => {
            // The value of NAME has the prefix in front of the given name.
            let mut given = given.to_string();
            if !prefix.is_empty()
                && let Some(rest) = given.strip_prefix(prefix.as_str())
            {
                given = rest.trim().to_string();
            }
            given
        }
    };
    // "Иван Петров" with _PATR "Петров": the patronymic is not part of the given name
    // (the export writes both, spec 8.2.2).
    if !patronymic.is_empty() {
        if given == patronymic {
            given.clear();
        } else if let Some(rest) = given.strip_suffix(patronymic.as_str())
            && rest.ends_with(char::is_whitespace)
        {
            given = rest.trim_end().to_string();
        }
    }
    let surname_prefix = sub("SPFX");
    let surname = match sub("SURN") {
        found if !found.is_empty() => [surname_prefix.as_str(), found.as_str()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" "),
        _ => surname.to_string(),
    };
    let suffix = match sub("NSFX") {
        found if !found.is_empty() => found,
        _ => suffix.to_string(),
    };
    NameFields {
        prefix,
        given,
        patronymic,
        surname,
        birth_surname: String::new(),
        nickname: sub("NICK"),
        suffix,
    }
}

/// The kind of a name from its `TYPE` (and in 7.0 the `PHRASE` under it).
fn name_kind(typed: &str, phrase: &str) -> OtherNameKind {
    let typed = typed.trim().to_lowercase();
    let text = if typed == "other" && !phrase.trim().is_empty() {
        phrase.trim().to_lowercase()
    } else {
        typed
    };
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if has(&["birth", "maiden", "рожд", "момин"]) {
        OtherNameKind::Birth
    } else if has(&["married", "брак"]) {
        OtherNameKind::Married
    } else if has(&["aka", "alias", "nickname", "псевдоним", "прякор"]) {
        OtherNameKind::Alias
    } else if has(&["adopt", "осинов"]) {
        OtherNameKind::Adopted
    } else if has(&["latin", "латин", "romanized"]) {
        OtherNameKind::Latin
    } else if has(&["relig", "монаш", "духовн"]) {
        OtherNameKind::Religious
    } else {
        OtherNameKind::Other
    }
}

/// Whether `name` is `main` with another surname and nothing else: how the export
/// writes the surname by birth.
fn is_birth_surname_of(name: &NameFields, main: &NameFields) -> bool {
    main.birth_surname.is_empty()
        && !name.surname.is_empty()
        && name.surname != main.surname
        && name.birth_surname.is_empty()
        && name.prefix == main.prefix
        && name.given == main.given
        && name.patronymic == main.patronymic
        && name.nickname == main.nickname
        && name.suffix == main.suffix
}

/// A `TYPE` of a marriage that only says which marriage it is.
fn is_marriage_marker(head: &str) -> bool {
    matches!(
        head.trim().to_lowercase().as_str(),
        "civil"
            | "civil marriage"
            | "religious"
            | "religious marriage"
            | "church"
            | "church marriage"
            | "church wedding"
            | "граждански"
            | "граждански брак"
            | "църковен"
            | "църковен брак"
    )
}

/// A civil and a church marriage that are equal in everything else, both with a `TYPE`
/// that says so (`true`), are one marriage with both rites (spec 8.1.2). Not when there
/// is more than one of either: it is not clear which belong together.
fn fold_marriages(events: Vec<(XEvent, bool)>) -> Vec<XEvent> {
    use EventKind::{ChurchMarriage, CivilMarriage};
    let marked = |kind: EventKind, like: &XEvent| -> Vec<usize> {
        events
            .iter()
            .enumerate()
            .filter(|(_, (event, marked))| {
                *marked
                    && event.kind == kind
                    && *event
                        == XEvent {
                            kind,
                            ..like.clone()
                        }
            })
            .map(|(index, _)| index)
            .collect()
    };
    let mut both = Vec::new();
    let mut dropped = Vec::new();
    for (index, (event, is_marked)) in events.iter().enumerate() {
        if !*is_marked || event.kind != CivilMarriage {
            continue;
        }
        if let ([_], [church]) = (
            &marked(CivilMarriage, event)[..],
            &marked(ChurchMarriage, event)[..],
        ) {
            both.push(index.min(*church));
            dropped.push(index.max(*church));
        }
    }
    events
        .into_iter()
        .enumerate()
        .filter(|(index, _)| !dropped.contains(index))
        .map(|(index, (mut event, _))| {
            event.both_rites = both.contains(&index);
            event
        })
        .collect()
}

/// A `TIME` ("14:30", "9:05:12.5Z") as "HH:MM"; the seconds are not kept.
fn time(value: &str) -> Option<String> {
    let value = value.trim().trim_end_matches(['Z', 'z']);
    let mut parts = value.splitn(3, ':');
    let (hour, minute) = (parts.next().filter(|h| !h.is_empty())?, parts.next()?);
    if let Some(seconds) = parts.next() {
        let (whole, fraction) = seconds.split_once('.').unwrap_or((seconds, "0"));
        let digits = |text: &str| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
        if whole.len() != 2 || !digits(whole) || whole > "59" || !digits(fraction) {
            return None;
        }
    }
    let time = format!("{hour:0>2}:{minute}");
    is_time(&time).then_some(time)
}

/// An app kind by its name in Bulgarian or English ("Военна служба", "Military service"),
/// if it fits a person (`couple` false) or a couple.
fn kind_by_name(name: &str, couple: bool) -> Option<EventKind> {
    use EventKind as E;
    let name = name.trim().to_lowercase();
    if name.is_empty() {
        return None;
    }
    let kinds: &[EventKind] = if couple {
        &[
            E::Engagement,
            E::CivilMarriage,
            E::ChurchMarriage,
            E::Separation,
            E::Divorce,
            E::Other,
        ]
    } else {
        &[
            E::Birth,
            E::Baptism,
            E::Death,
            E::Burial,
            E::Education,
            E::Occupation,
            E::Residence,
            E::Migration,
            E::Military,
            E::Religion,
            E::Award,
            E::Other,
        ]
    };
    kinds.iter().copied().find(|&kind| {
        let (bg, en) = kind_label(kind);
        name == bg.to_lowercase() || name == en.to_lowercase()
    })
}

fn relation(value: &str) -> ChildRelation {
    match value.trim().to_lowercase().as_str() {
        "birth" | "natural" | "biological" => ChildRelation::Biological,
        "adopted" => ChildRelation::Adopted,
        "foster" => ChildRelation::Foster,
        "step" => ChildRelation::Step,
        _ => ChildRelation::Unknown,
    }
}

/// Whether an `OBJE` under a person marks the profile photo (`_PRIM Y`).
fn is_primary(node: &Node) -> bool {
    node.children
        .iter()
        .chain(
            node.children_with("FILE")
                .flat_map(|file| file.children.iter()),
        )
        .any(|child| child.tag == "_PRIM" && child.value.trim().eq_ignore_ascii_case("Y"))
}

/// The media type from `FORM` (with `TYPE` or `MEDI` under it).
fn media_kind(form: Option<&Node>) -> Option<MediaKind> {
    let form = form?;
    let typed = form
        .child("TYPE")
        .or_else(|| form.child("MEDI"))
        .map(|t| t.value.trim().to_lowercase())?;
    Some(match typed.as_str() {
        "photo" | "tombstone" => MediaKind::Photo,
        "audio" => MediaKind::Audio,
        "video" | "film" => MediaKind::Video,
        "book" | "card" | "manuscript" | "map" | "newspaper" | "magazine" | "fiche"
        | "document" => MediaKind::Document,
        "electronic" => MediaKind::Other,
        _ => return None,
    })
}

/// The last part of a path or address ("C:\\Снимки\\баба.jpg" → "баба.jpg").
pub fn file_name_of(path: &str) -> String {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let name = name.split(['?', '#']).next().unwrap_or(name);
    percent_decode(name)
}

/// Decodes "%20" and the like (GEDCOM 7.0 writes files as URIs).
pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && index + 2 < bytes.len()
            && bytes[index + 1].is_ascii_hexdigit()
            && bytes[index + 2].is_ascii_hexdigit()
            && let Ok(byte) = u8::from_str_radix(&text[index + 1..index + 3], 16)
        {
            out.push(byte);
            index += 3;
            continue;
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

/// "N42.5" → 42.5, "S12" → -12, "-12.5" → -12.5.
fn coordinate(value: &str, positive: char, negative: char) -> Option<f64> {
    let value = value.trim().replace(',', ".");
    let (sign, number) = match value.chars().next()? {
        c if c.eq_ignore_ascii_case(&positive) => (1.0, &value[1..]),
        c if c.eq_ignore_ascii_case(&negative) => (-1.0, &value[1..]),
        _ => (1.0, value.as_str()),
    };
    number
        .trim()
        .parse::<f64>()
        .ok()
        .map(|n| sign * n)
        .filter(|n| n.is_finite())
}

/// An address on one line: the `ADDR` value and its parts.
fn address(node: &Node) -> String {
    let mut parts: Vec<String> = node
        .value
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect();
    if parts.is_empty() {
        for tag in ["ADR1", "ADR2", "ADR3", "CITY", "STAE", "POST", "CTRY"] {
            let value = node.value_of(tag).trim();
            if !value.is_empty() {
                parts.push(value.to_string());
            }
        }
    }
    parts.join(", ")
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn text_date(text: &str) -> DateValue {
    DateValue {
        kind: crate::tree::dates::DateKind::Text,
        calendar: Default::default(),
        start: None,
        end: None,
        text: text.to_string(),
    }
}

/// A node the app has no place for, as lines: "NAME › _TAG value" with the lines under it.
fn unknown_lines(node: &Node, parent: &str, out: &mut Vec<String>) {
    fn walk(node: &Node, depth: usize, prefix: &str, out: &mut Vec<String>) {
        let indent = "\u{a0}\u{a0}".repeat(depth);
        let value = node.value.replace('\n', " / ");
        let line = format!("{indent}{prefix}{} {}", node.tag, value);
        out.push(line.trim_end().to_string());
        for child in &node.children {
            walk(child, depth + 1, "", out);
        }
    }
    let prefix = if parent.is_empty() {
        String::new()
    } else {
        format!("{parent} › ")
    };
    walk(node, 0, &prefix, out);
}

pub fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Plain text as a formatted note: paragraphs at blank lines, line breaks kept.
/// Text that is already HTML (some programs write it) is read as text first.
pub fn text_to_html(text: &str) -> String {
    let text = if looks_like_html(text) {
        super::html::to_text(text)
    } else {
        text.replace("\r\n", "\n")
    };
    text.split("\n\n")
        .map(str::trim)
        .filter(|paragraph| !paragraph.is_empty())
        .map(|paragraph| {
            let lines: Vec<String> = paragraph
                .lines()
                .map(|line| escape(line.trim_end()))
                .collect();
            format!("<p>{}</p>", lines.join("<br>"))
        })
        .collect()
}

fn looks_like_html(text: &str) -> bool {
    let lower = text.to_lowercase();
    [
        "<p>", "<br", "</p>", "<b>", "<i>", "<div", "<ul", "<li>", "&nbsp;",
    ]
    .iter()
    .any(|tag| lower.contains(tag))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gedcom::lines::parse;

    fn read_text(text: &str, split: bool) -> Parsed {
        let (records, _) = parse(text);
        read(
            &records,
            ReadOptions {
                split_patronymic: split,
                bulgarian: true,
            },
        )
    }

    #[test]
    fn associations_from_both_versions_and_other_programs() {
        let parsed = read_text(
            "0 @I1@ INDI
1 NAME Иван /Петров/
1 ASSO @I2@
2 RELA Godfather
1 ASSO @I3@
2 RELA кума
1 ASSO @I2@
2 ROLE WITN
1 ASSO @I3@
2 ROLE OTHER
3 PHRASE учител
1 ASSO @I3@
2 ROLE NGHBR
1 ASSO @I1@
2 RELA Friend
1 ASSO @I9@
2 RELA Friend
0 @I2@ INDI
1 NAME Петър /Петров/
0 @I3@ INDI
1 NAME Мария /Петрова/
0 TRLR
",
            false,
        );
        let roles: Vec<(usize, AssociationRole, &str)> = parsed.data.people[0]
            .associations
            .iter()
            .map(|a| (a.associate, a.role, a.custom_role.as_str()))
            .collect();
        assert_eq!(
            roles,
            vec![
                (1, AssociationRole::Godparent, ""),
                (2, AssociationRole::Kum, ""),
                (1, AssociationRole::Witness, ""),
                (2, AssociationRole::Other, "учител"),
                (2, AssociationRole::Other, "Neighbour"),
            ],
            "not with themselves, not with a missing person"
        );
        assert_eq!(parsed.warnings.len(), 1, "the missing @I9@");
    }

    #[test]
    fn names_with_all_parts() {
        let parsed = read_text(
            "0 @I1@ INDI\n1 NAME д-р Иван Петров /Иванов/ мл.\n2 NPFX д-р\n2 GIVN Иван Петров\n2 SURN Иванов\n2 NSFX мл.\n2 NICK Ванката\n2 _MARNM Петрова\n1 NAME Ivan /Ivanov/\n2 TYPE aka\n1 NAME Иван /Попов/\n2 TYPE birth\n1 SEX M\n0 TRLR\n",
            false,
        );
        let person = &parsed.data.people[0];
        assert_eq!(person.sex, Sex::Male);
        assert_eq!(person.name.prefix, "д-р");
        assert_eq!(person.name.given, "Иван Петров");
        assert_eq!(person.name.surname, "Иванов");
        assert_eq!(person.name.suffix, "мл.");
        assert_eq!(person.name.nickname, "Ванката");
        // A man's birth surname is not taken from a birth name (only a woman's is).
        assert_eq!(person.name.birth_surname, "");
        let kinds: Vec<OtherNameKind> = person.other_names.iter().map(|n| n.kind).collect();
        assert_eq!(
            kinds,
            vec![
                OtherNameKind::Married,
                OtherNameKind::Alias,
                OtherNameKind::Birth
            ]
        );
        assert_eq!(person.other_names[0].name.surname, "Петрова");
        assert_eq!(parsed.patronymics.candidates, 1);
        assert_eq!(parsed.patronymics.looking_like, 1);
        assert!(parsed.patronymics.suggested());
        assert_eq!(parsed.patronymics.examples[0].patronymic, "Петров");
    }

    #[test]
    fn patronymic_from_patr_or_from_two_words() {
        let text = "0 @I1@ INDI\n1 NAME Иван /Петров/\n2 _PATR Георгиев\n0 @I2@ INDI\n1 NAME Мария Иванова /Петрова/\n1 SEX F\n1 NAME Мария /Колева/\n2 TYPE maiden\n0 TRLR\n";
        let kept = read_text(text, false);
        assert_eq!(kept.data.people[0].name.patronymic, "Георгиев");
        assert_eq!(kept.data.people[1].name.given, "Мария Иванова");
        assert_eq!(kept.data.people[1].name.birth_surname, "Колева");
        let split = read_text(text, true);
        assert_eq!(split.data.people[1].name.given, "Мария");
        assert_eq!(split.data.people[1].name.patronymic, "Иванова");
        // Only the name without _PATR is a candidate.
        assert_eq!(split.patronymics.candidates, 1);
    }

    #[test]
    fn events_places_notes_and_unknown_data() {
        let parsed = read_text(
            "0 @I1@ INDI\n1 NAME Иван /Петров/\n1 BIRT\n2 DATE 5 MAR 1890\n2 PLAC с. Баня, обл. Пловдив, България\n3 MAP\n4 LATI N42.55\n4 LONG E24.83\n2 NOTE Роден у дома\n1 OCCU учител\n2 DATE FROM 1912 TO 1934\n1 EVEN\n2 TYPE Кумство\n2 DATE около войната\n1 GRAD\n2 DATE 1910\n1 _XYZ странно\n2 _SUB вътре\n1 RESN locked\n1 _UID 123ABC\n1 CHAN\n2 DATE 1 JAN 2020\n1 NOTE @N1@\n0 @N1@ NOTE Първи ред\n1 CONT втори <ред>\n0 TRLR\n",
            false,
        );
        let person = &parsed.data.people[0];
        assert_eq!(person.events.len(), 4);
        let birth = &person.events[0];
        assert_eq!(birth.kind, EventKind::Birth);
        assert_eq!(birth.date.as_ref().unwrap().start.unwrap().year, 1890);
        let place = birth.place.as_ref().unwrap();
        assert_eq!(place.path, "с. Баня, обл. Пловдив, България");
        assert_eq!(
            (place.latitude, place.longitude),
            (Some(42.55), Some(24.83))
        );
        assert_eq!(birth.note, "<p>Роден у дома</p>");
        let occupation = &person.events[1];
        assert_eq!(occupation.kind, EventKind::Occupation);
        assert_eq!(occupation.description, "учител");
        let custom = &person.events[2];
        assert_eq!(
            (custom.kind, custom.custom_kind.as_str()),
            (EventKind::Other, "Кумство")
        );
        assert_eq!(custom.date.as_ref().unwrap().text, "около войната");
        assert_eq!(person.events[3].custom_kind, "Дипломиране");
        assert!(
            person
                .note
                .starts_with("<p>Първи ред<br>втори &lt;ред&gt;</p>")
        );
        assert!(person.note.contains("<strong>Данни от импорта</strong>"));
        assert!(
            person
                .note
                .contains("_XYZ странно<br>\u{a0}\u{a0}_SUB вътре<br>RESN locked")
        );
        assert!(!person.note.contains("_UID"));
        assert!(!person.note.contains("CHAN"));
        assert_eq!(parsed.warnings.len(), 1);
        assert_eq!(parsed.warnings[0].kind, WarningKind::Date);
        assert_eq!(parsed.warnings[0].text, "около войната");
    }

    fn birth(lines: &str) -> XEvent {
        let parsed = read_text(
            &format!("0 @I1@ INDI\n1 NAME Иван /Петров/\n1 BIRT\n{lines}0 TRLR\n"),
            false,
        );
        parsed.data.people[0].events[0].clone()
    }

    #[test]
    fn event_times() {
        for (value, expected) in [
            ("14:30", "14:30"),
            ("9:05", "09:05"),
            ("23:59:59", "23:59"),
            ("00:00:00.125Z", "00:00"),
            ("7:15Z", "07:15"),
        ] {
            let event = birth(&format!("2 DATE 5 MAR 1890\n3 TIME {value}\n"));
            assert_eq!(event.time.as_deref(), Some(expected), "{value}");
            assert_eq!(event.note, "", "{value}");
        }
        for value in [
            "24:00", "14:60", "14", "14:3", ":30", "2 pm", "14:30:7", "14:30:99",
        ] {
            let event = birth(&format!("2 DATE 5 MAR 1890\n3 TIME {value}\n"));
            assert_eq!(event.time, None, "{value}");
            assert!(
                event.note.contains(&format!("DATE › TIME {value}")),
                "{value}: {}",
                event.note
            );
        }
        // Only an exact date has a time.
        for date in ["MAR 1890", "ABT 5 MAR 1890", "(в неделя)"] {
            let event = birth(&format!("2 DATE {date}\n3 TIME 14:30\n"));
            assert_eq!(event.time, None, "{date}");
            assert!(event.note.contains("DATE › TIME 14:30"), "{date}");
        }
    }

    #[test]
    fn birth_registration() {
        // The note is known in both languages and wherever it stands.
        for label in ["записан на", "registered on"] {
            let event = birth(&format!(
                "2 NOTE {label} 12 APR 1891\n2 NOTE Роден у дома\n2 _REGDATE 12 APR 1891\n"
            ));
            assert_eq!(event.registered, dates::parse("12 APR 1891"));
            assert_eq!(event.date, None);
            assert_eq!(event.note, "<p>Роден у дома</p>");
        }
        // Changed by another program, it is a note like the others.
        let event = birth("2 _REGDATE 12 APR 1891\n2 NOTE записан на 13 APR 1891\n");
        assert_eq!(event.note, "<p>записан на 13 APR 1891</p>");
        // The user's own note with the same words stays.
        let event = birth("2 _REGDATE 1891\n2 NOTE записан на 1891\n2 NOTE записан на 1891\n");
        assert_eq!(event.note, "<p>записан на 1891</p>");
        // A second one, or one of another event, is imported data.
        let event = birth("2 _REGDATE 1891\n2 _REGDATE 1892\n");
        assert_eq!(event.registered, dates::parse("1891"));
        assert!(event.note.contains("_REGDATE 1892"));
        let parsed = read_text(
            "0 @I1@ INDI\n1 NAME Иван /Петров/\n1 DEAT\n2 _REGDATE 1950\n0 TRLR\n",
            false,
        );
        let death = &parsed.data.people[0].events[0];
        assert_eq!(death.registered, None);
        assert!(death.note.contains("_REGDATE 1950"));
    }

    #[test]
    fn a_civil_and_a_church_marriage_as_one() {
        let couple = |events: &str| {
            let parsed = read_text(
                &format!(
                    "0 @I1@ INDI\n1 NAME Иван /Петров/\n0 @I2@ INDI\n1 NAME Мария /Петрова/\n0 @S1@ SOUR\n1 TITL Регистър\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n{events}0 TRLR\n"
                ),
                false,
            );
            parsed.data.families[0].events.clone()
        };
        let same = "2 DATE 1 MAY 1912\n3 TIME 11:00\n2 PLAC Баня\n2 NOTE Голяма сватба\n2 SOUR @S1@\n3 PAGE 5\n";
        let civil = format!("1 MARR\n2 TYPE Civil; в храма\n{same}");
        let church = format!("1 MARR\n2 TYPE Religious; в храма\n{same}");

        let events = couple(&format!("{church}1 DIV\n{civil}"));
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].kind, EventKind::ChurchMarriage, "the first one's");
        assert!(events[0].both_rites);
        assert_eq!(events[0].description, "в храма");
        assert_eq!(events[0].citations.len(), 1);
        assert!(!events[1].both_rites);
        assert_eq!(
            couple("1 MARR Y\n2 TYPE civil\n1 MARR Y\n2 TYPE church\n").len(),
            1
        );

        // Any difference keeps two events.
        for (from, to) in [
            ("1 MAY", "2 MAY"),
            ("11:00", "12:00"),
            ("Баня", "Пловдив"),
            ("в храма", "в селото"),
            ("Голяма", "Малка"),
            ("PAGE 5", "PAGE 6"),
            ("2 TYPE Religious; в храма\n", ""),
            ("2 TYPE Religious; в храма\n", "2 TYPE сватба\n"),
            ("2 SOUR @S1@", "2 OBJE\n3 FILE a.png\n2 SOUR @S1@"),
        ] {
            let other = church.replace(from, to);
            assert_ne!(other, church, "{from}");
            let events = couple(&format!("{civil}{other}"));
            assert_eq!(events.len(), 2, "{from} -> {to}");
            assert!(events.iter().all(|event| !event.both_rites));
        }
        // Without a TYPE the kind is only a guess, also when nothing else differs.
        let bare = couple("1 MARR\n2 TYPE Civil\n2 DATE 1912\n1 MARR\n2 DATE 1912\n");
        assert_eq!(bare.len(), 2);
        assert!(bare.iter().all(|event| !event.both_rites));
        // Three candidates: it is not clear which two belong together.
        let events = couple(&format!("{civil}{church}{church}"));
        assert_eq!(events.len(), 3);
        assert!(events.iter().all(|event| !event.both_rites));
    }

    #[test]
    fn families_children_and_relations() {
        let parsed = read_text(
            "0 @I1@ INDI\n1 NAME Иван /Петров/\n0 @I2@ INDI\n1 NAME Мария /Петрова/\n0 @I3@ INDI\n1 NAME Петър /Иванов/\n1 FAMC @F1@\n2 PEDI adopted\n0 @I4@ INDI\n1 NAME Ана /Иванова/\n1 FAMC @F1@\n0 @I5@ INDI\n1 NAME Гео /Иванов/\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 CHIL @I5@\n2 _FREL Natural\n2 _MREL Step\n1 MARR\n2 TYPE civil\n2 DATE 1912\n1 DIV\n1 CHIL @I99@\n0 TRLR\n",
            false,
        );
        let family = &parsed.data.families[0];
        assert_eq!(family.kind, FamilyKind::Marriage);
        assert_eq!((family.partner1, family.partner2), (Some(0), Some(1)));
        assert_eq!(family.events[0].kind, EventKind::CivilMarriage);
        assert_eq!(family.events[1].kind, EventKind::Divorce);
        let children: Vec<(usize, ChildRelation, ChildRelation)> = family
            .children
            .iter()
            .map(|c| (c.person, c.relation1, c.relation2))
            .collect();
        assert_eq!(
            children,
            vec![
                (2, ChildRelation::Adopted, ChildRelation::Adopted),
                (4, ChildRelation::Biological, ChildRelation::Step),
                // Only in the person's FAMC.
                (3, ChildRelation::Biological, ChildRelation::Biological),
            ]
        );
        assert_eq!(parsed.warnings[0].kind, WarningKind::Pointer);
        assert_eq!(parsed.warnings[0].text, "@I99@");
    }

    #[test]
    fn sources_citations_and_repositories() {
        let parsed = read_text(
            "0 @R1@ REPO\n1 NAME ДА Пловдив\n1 ADDR ул. Цар Асен 26\n2 CITY Пловдив\n1 PHON 032 123\n0 @S1@ SOUR\n1 TITL Регистър на ражданията\n1 AUTH Община Баня\n1 PUBL 1890\n1 REPO @R1@\n2 CALN 12\n1 TEXT Иван, син на Петър\n0 @I1@ INDI\n1 NAME Иван /Петров/\n1 SOUR @S1@\n2 PAGE с. 12\n2 QUAY 3\n2 DATA\n3 DATE 6 MAR 1890\n3 TEXT Роден на 5 март\n1 BIRT\n2 SOUR Спомени на баба\n3 PAGE л. 2\n1 DEAT\n2 SOUR Спомени на баба\n0 TRLR\n",
            false,
        );
        let repository = &parsed.data.repositories[0];
        assert_eq!(repository.name, "ДА Пловдив");
        assert_eq!(repository.address, "ул. Цар Асен 26; 032 123");
        let source = &parsed.data.sources[0];
        assert_eq!(source.title, "Регистър на ражданията");
        assert_eq!(source.author, "Община Баня");
        assert_eq!(source.repository, Some(0));
        assert!(source.note.contains("Текст: Иван, син на Петър"));
        assert!(source.note.contains("REPO › CALN 12"));
        let person = &parsed.data.people[0];
        let citation = &person.citations[0];
        assert_eq!(citation.page, "с. 12");
        assert_eq!(citation.reliability, Some(3));
        assert_eq!(citation.date.as_ref().unwrap().start.unwrap().day, Some(6));
        assert_eq!(citation.note, "Роден на 5 март");
        // A citation without a record creates one source, used twice.
        assert_eq!(parsed.data.sources.len(), 2);
        assert_eq!(parsed.data.sources[1].title, "Спомени на баба");
        assert_eq!(person.events[0].citations[0].source, 1);
        assert_eq!(person.events[0].citations[0].page, "л. 2");
        assert_eq!(person.events[1].citations[0].source, 1);
    }

    #[test]
    fn media_records_inline_objects_and_photos() {
        let parsed = read_text(
            "0 @M1@ OBJE\n1 FILE снимки/сватба.jpg\n2 FORM jpg\n3 TYPE photo\n2 TITL Сватбата\n0 @I1@ INDI\n1 NAME Иван /Петров/\n1 OBJE\n2 FILE C:\\Снимки\\Иван.JPG\n2 FORM jpg\n2 _PRIM Y\n1 OBJE @M1@\n0 @I2@ INDI\n1 NAME Мария /Петрова/\n1 OBJE @M1@\n1 OBJE\n2 FILE c:/снимки/иван.jpg\n1 BIRT\n2 OBJE\n3 FILE https://example.com/a%20b.jpg\n0 @S1@ SOUR\n1 TITL Писмо\n1 OBJE @M9@\n0 TRLR\n",
            false,
        );
        assert_eq!(parsed.data.media.len(), 3);
        assert_eq!(parsed.media_refs[0].file, "снимки/сватба.jpg");
        assert_eq!(parsed.media_refs[0].kind, Some(MediaKind::Photo));
        assert_eq!(parsed.data.media[0].title, "Сватбата");
        assert_eq!(parsed.data.media[1].file_name, "Иван.JPG");
        assert_eq!(parsed.data.media[2].file_name, "a b.jpg");
        let ivan = &parsed.data.people[0];
        assert_eq!(ivan.media, vec![1, 0]);
        assert_eq!(
            ivan.photo,
            Some(XPhoto {
                media: 1,
                crop: None
            })
        );
        let maria = &parsed.data.people[1];
        // The same file written differently is one media item.
        assert_eq!(maria.media, vec![0, 1]);
        assert_eq!(maria.photo, None);
        assert_eq!(maria.events[0].media, vec![2]);
        assert_eq!(parsed.warnings[0].kind, WarningKind::Pointer);
    }

    #[test]
    fn people_with_omitted_clans_inherit_none() {
        let text = "0 HEAD\n1 SOUR DZHINS\n0 @I1@ INDI\n1 NAME Петър\n1 SEX M\n\
            0 @I2@ INDI\n1 NAME Мара\n1 SEX F\n\
            0 @I3@ INDI\n1 NAME Иван\n1 _CLANS OMITTED\n\
            0 @I4@ INDI\n1 NAME Васил\n1 _CLANS OMITTED\n\
            0 @I5@ INDI\n1 NAME Георги\n1 _CLANS OMITTED\n\
            0 @I6@ INDI\n1 NAME Коста\n\
            0 @I7@ INDI\n1 NAME Стоян\n1 _CLANS OMITTED\n1 FAMC @F1@\n\
            0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n\
            1 CHIL @I4@\n2 _FREL Adopted\n\
            1 CHIL @I5@\n2 _FREL Adopted\n2 _FCLAN Y\n\
            1 CHIL @I6@\n0 TRLR\n";
        let links = |text: &str| -> Vec<(ClanInherit, ClanInherit)> {
            read_text(text, false).data.families[0]
                .children
                .iter()
                .map(|child| (child.inherit1, child.inherit2))
                .collect()
        };
        let auto = (ClanInherit::Auto, ClanInherit::Auto);
        let off = (ClanInherit::Off, ClanInherit::Auto);
        // Васил is adopted and does not inherit anyway; Коста is told in full; Стоян is
        // linked only by FAMC.
        assert_eq!(links(text), [off, auto, off, auto, off]);

        // Other programs' files stay as they are.
        let other = text.replace("DZHINS", "OTHER");
        let on = (ClanInherit::On, ClanInherit::Auto);
        assert_eq!(links(&other), [auto, auto, on, auto, auto]);

        // The father can be partner 2.
        let swapped = text.replace("1 HUSB @I1@\n1 WIFE @I2@", "1 HUSB @I2@\n1 WIFE @I1@");
        assert_eq!(links(&swapped)[0], (ClanInherit::Auto, ClanInherit::Off));
    }

    #[test]
    fn header_and_unknown_records() {
        let parsed = read_text(
            "0 HEAD\n1 SOUR MYHERITAGE\n2 NAME MyHeritage Family Tree Builder\n2 VERS 5.5.1\n1 GEDC\n2 VERS 5.5.1\n1 NOTE Бележка за файла\n0 @U1@ SUBM\n1 NAME Аз\n0 @P1@ _PLAC\n0 @P2@ _PLAC\n0 TRLR\n",
            false,
        );
        assert_eq!(parsed.header.version, "5.5.1");
        assert_eq!(
            parsed.header.program,
            "MyHeritage Family Tree Builder 5.5.1"
        );
        let kinds: Vec<(WarningKind, &str)> = parsed
            .warnings
            .iter()
            .map(|w| (w.kind, w.text.as_str()))
            .collect();
        assert_eq!(kinds, vec![(WarningKind::Record, "_PLAC (2)")]);
        assert_eq!(parsed.data.note, "<p>Бележка за файла</p>");
    }

    #[test]
    fn percent_and_file_names() {
        assert_eq!(percent_decode("a%20b%D0%98"), "a bИ");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(file_name_of("C:\\a\\b.jpg"), "b.jpg");
        assert_eq!(file_name_of("media/x%20y.png?v=1"), "x y.png");
    }

    #[test]
    fn html_notes_become_text_first() {
        assert_eq!(
            text_to_html("<p>Един <b>ред</b></p><p>Втори &amp; трети</p>"),
            "<p>Един ред</p><p>Втори &amp; трети</p>"
        );
        assert_eq!(text_to_html("а\n\nб\nв"), "<p>а</p><p>б<br>в</p>");
    }
}
