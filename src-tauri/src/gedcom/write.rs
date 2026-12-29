//! Writes a tree as GEDCOM 5.5.1 or 7.0 text (spec 8.2.2). The choices follow what the
//! import reads back, so that an export and a re-import give the same data.

use super::dates::{self, Dialect};
use super::html;
use crate::tree::associations::AssociationRole;
use crate::tree::dates::DateValue;
use crate::tree::events::EventKind;
use crate::tree::exchange::{
    TreeData, XAssociation, XCitation, XEvent, XFamily, XMedia, XPerson, XPlace, XRepository,
    XSource,
};
use crate::tree::families::{ChildRelation, ClanInherit, FamilyKind};
use crate::tree::media::MediaKind;
use crate::tree::people::{LivingStatus, NameFields, OtherNameKind, Sex};
use std::collections::HashMap;

/// Which GEDCOM to write.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Version {
    V551,
    V7,
}

pub struct WriteOptions<'a> {
    pub version: Version,
    /// Labels ("Жив човек", the names of event kinds) in Bulgarian, else in English.
    pub bulgarian: bool,
    /// The `FILE` of each media item, by its index in [`TreeData::media`].
    pub media_paths: &'a [String],
    /// The name of the `.ged` (5.5.1 writes it into the header).
    pub file_name: &'a str,
    /// When the file is written: (year, month, day, hour, minute, second).
    pub now: (i32, u32, u32, u32, u32, u32),
}

/// Longest value on one line of a 5.5.1 file, in bytes, before it goes on with `CONC`.
/// (The standard allows 255 characters per line with the level and the tag.)
const MAX_VALUE_BYTES: usize = 200;

const MONTHS: [&str; 12] = [
    "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

/// `HEAD.SOUR` of the files of this app.
pub(super) const PROGRAM_ID: &str = "DZHINS";
/// `TYPE` of a `FACT` that is a clan, the same in both languages (spec 8.2.2).
pub(super) const CLAN_TYPE: &str = "Джинс";
/// Value of `_CLANS` for a person whose clans the privacy options left out.
pub(super) const CLANS_OMITTED: &str = "OMITTED";

/// The GEDCOM text of a tree.
pub fn write(data: &TreeData, options: &WriteOptions<'_>) -> String {
    let mut writer = Writer {
        out: String::new(),
        version: options.version,
        bulgarian: options.bulgarian,
        media_paths: options.media_paths,
    };
    writer.header(options, &data.note);
    let links = Links::of(data);
    for (index, person) in data.people.iter().enumerate() {
        writer.person(index, person, data, &links);
    }
    for (index, family) in data.families.iter().enumerate() {
        writer.family(index, family, data);
    }
    for (index, source) in data.sources.iter().enumerate() {
        writer.source(index, source);
    }
    for (index, repository) in data.repositories.iter().enumerate() {
        writer.repository(index, repository);
    }
    for (index, media) in data.media.iter().enumerate() {
        writer.media(index, media);
    }
    writer.line(0, "TRLR", "");
    writer.out
}

/// Which couples a person belongs to, as a partner and as a child.
struct Links {
    partner_in: HashMap<usize, Vec<usize>>,
    child_in: HashMap<usize, Vec<usize>>,
}

impl Links {
    fn of(data: &TreeData) -> Self {
        let mut links = Self {
            partner_in: HashMap::new(),
            child_in: HashMap::new(),
        };
        for (index, family) in data.families.iter().enumerate() {
            for partner in [family.partner1, family.partner2].into_iter().flatten() {
                links.partner_in.entry(partner).or_default().push(index);
            }
            for child in &family.children {
                links.child_in.entry(child.person).or_default().push(index);
            }
        }
        links
    }
}

struct Writer<'a> {
    out: String,
    version: Version,
    bulgarian: bool,
    media_paths: &'a [String],
}

/// The role of another relation in words (`RELA`, or `PHRASE` in 7.0).
fn role_label(association: &XAssociation) -> String {
    match association.role {
        AssociationRole::Godparent => "Godparent".into(),
        AssociationRole::Kum => "Kum".into(),
        AssociationRole::Witness => "Witness".into(),
        AssociationRole::Guardian => "Guardian".into(),
        AssociationRole::Friend => "Friend".into(),
        AssociationRole::Other if association.custom_role.trim().is_empty() => "Other".into(),
        AssociationRole::Other => association.custom_role.clone(),
    }
}

fn xref(letter: char, index: usize) -> String {
    format!("@{letter}{}@", index + 1)
}

impl Writer<'_> {
    fn dialect(&self) -> Dialect {
        match self.version {
            Version::V551 => Dialect::V551,
            Version::V7 => Dialect::V7,
        }
    }

    fn label(&self, bg: &'static str, en: &'static str) -> &'static str {
        if self.bulgarian { bg } else { en }
    }

    // -----------------------------------------------------------------------------
    // Lines

    /// One line with a text value; line breaks go on as `CONT`, long lines in 5.5.1 as
    /// `CONC`. `@` is doubled as the version wants it.
    fn line(&mut self, level: usize, tag: &str, value: &str) {
        let value = value.replace("\r\n", "\n").replace('\r', "\n");
        let mut lines = value.split('\n');
        let first = lines.next().unwrap_or("");
        self.physical(level, tag, first);
        for next in lines {
            self.physical(level + 1, "CONT", next);
        }
    }

    /// A line that holds a pointer ("1 HUSB @I1@"): never escaped.
    fn pointer(&mut self, level: usize, tag: &str, pointer: &str) {
        self.raw(level, None, tag, pointer);
    }

    fn record(&mut self, xref: &str, tag: &str) {
        self.raw(0, Some(xref), tag, "");
    }

    /// A line without line breaks, split with `CONC` in 5.5.1 when it is long.
    fn physical(&mut self, level: usize, tag: &str, value: &str) {
        let escaped = self.escape(value);
        match self.version {
            Version::V7 => self.raw(level, None, tag, &escaped),
            Version::V551 => {
                let mut rest = escaped.as_str();
                let mut tag = tag;
                let mut level_now = level;
                loop {
                    let cut = split_point(rest, MAX_VALUE_BYTES);
                    let (part, after) = rest.split_at(cut);
                    self.raw(level_now, None, tag, part);
                    if after.is_empty() {
                        break;
                    }
                    rest = after;
                    tag = "CONC";
                    level_now = level + 1;
                }
            }
        }
    }

    fn raw(&mut self, level: usize, xref: Option<&str>, tag: &str, value: &str) {
        self.out.push_str(&level.to_string());
        if let Some(xref) = xref {
            self.out.push(' ');
            self.out.push_str(xref);
        }
        self.out.push(' ');
        self.out.push_str(tag);
        if !value.is_empty() {
            self.out.push(' ');
            self.out.push_str(value);
        }
        self.out.push_str("\r\n");
    }

    fn escape(&self, value: &str) -> String {
        match self.version {
            // 5.5.1: every "@" in a text is written as "@@".
            Version::V551 => value.replace('@', "@@"),
            // 7.0: only a leading "@".
            Version::V7 if value.starts_with('@') => format!("@{value}"),
            Version::V7 => value.to_string(),
        }
    }

    /// A value only if it is not empty.
    fn some(&mut self, level: usize, tag: &str, value: &str) {
        let value = value.trim();
        if !value.is_empty() {
            self.line(level, tag, value);
        }
    }

    // -----------------------------------------------------------------------------
    // Header

    /// The header, with the note for the whole tree (spec 5.11).
    fn header(&mut self, options: &WriteOptions<'_>, note: &str) {
        let (year, month, day, hour, minute, second) = options.now;
        let month = MONTHS[usize::try_from(month.clamp(1, 12)).unwrap_or(1) - 1];
        if self.version == Version::V7 {
            self.out.push('\u{feff}');
        }
        self.line(0, "HEAD", "");
        self.line(1, "GEDC", "");
        match self.version {
            Version::V551 => {
                self.line(2, "VERS", "5.5.1");
                self.line(2, "FORM", "LINEAGE-LINKED");
            }
            Version::V7 => self.line(2, "VERS", "7.0"),
        }
        self.line(1, "SOUR", PROGRAM_ID);
        self.line(2, "VERS", env!("CARGO_PKG_VERSION"));
        self.line(2, "NAME", self.label("Джинс", "Dzhins"));
        self.line(1, "DATE", &format!("{day} {month} {year}"));
        self.line(2, "TIME", &format!("{hour:02}:{minute:02}:{second:02}"));
        match self.version {
            Version::V551 => {
                self.pointer(1, "SUBM", "@U1@");
                self.some(1, "FILE", options.file_name);
                self.line(1, "CHAR", "UTF-8");
                self.line(1, "LANG", self.label("Bulgarian", "English"));
                self.note(1, note);
                self.record("@U1@", "SUBM");
                self.line(1, "NAME", self.label("Не е посочено", "Not given"));
            }
            Version::V7 => {
                self.line(1, "LANG", self.label("bg", "en"));
                self.note(1, note);
            }
        }
    }

    // -----------------------------------------------------------------------------
    // People

    fn person(&mut self, index: usize, person: &XPerson, data: &TreeData, links: &Links) {
        self.record(&xref('I', index), "INDI");
        let main = &person.name;
        let name_is_empty = name_value(main).is_empty() && main.nickname.trim().is_empty();
        let birth_name = !main.birth_surname.trim().is_empty();
        if !name_is_empty
            || birth_name
            || !person.other_names.is_empty()
            || !person.name_citations.is_empty()
        {
            self.name(main, None, None, &person.name_citations);
        }
        // The surname by birth as a name of its own, which the import folds back.
        if birth_name {
            let birth = NameFields {
                surname: main.birth_surname.clone(),
                birth_surname: String::new(),
                ..main.clone()
            };
            self.name(&birth, Some(OtherNameKind::Birth), None, &[]);
        }
        for other in &person.other_names {
            self.name(
                &other.name,
                Some(other.kind),
                other.date.as_ref(),
                &other.citations,
            );
        }
        let sex = match (person.sex, self.version) {
            (Sex::Male, _) => "M",
            (Sex::Female, _) => "F",
            (Sex::Other, Version::V7) => "X",
            (Sex::Other, Version::V551) | (Sex::Unknown, _) => "U",
        };
        self.line(1, "SEX", sex);
        for event in &person.events {
            self.event(event);
        }
        for clan in &person.clans {
            self.line(1, "FACT", clan);
            self.line(2, "TYPE", CLAN_TYPE);
        }
        if person.clans_omitted {
            self.line(1, "_CLANS", CLANS_OMITTED);
        }
        // Deceased by hand, with nothing that says so: "died, details unknown".
        if person.living == LivingStatus::Deceased
            && !person
                .events
                .iter()
                .any(|event| matches!(event.kind, EventKind::Death | EventKind::Burial))
        {
            self.line(1, "DEAT", "Y");
        }
        for &family in links.child_in.get(&index).into_iter().flatten() {
            self.pointer(1, "FAMC", &xref('F', family));
            let relations = data.families[family]
                .children
                .iter()
                .find(|child| child.person == index)
                .map(|child| (child.relation1, child.relation2));
            if let Some((one, two)) = relations
                && one == two
            {
                let pedigree = match one {
                    ChildRelation::Adopted => Some("ADOPTED"),
                    ChildRelation::Foster => Some("FOSTER"),
                    _ => None,
                };
                if let Some(pedigree) = pedigree {
                    let pedigree = match self.version {
                        Version::V551 => pedigree.to_lowercase(),
                        Version::V7 => pedigree.to_string(),
                    };
                    self.line(2, "PEDI", &pedigree);
                }
            }
        }
        for &family in links.partner_in.get(&index).into_iter().flatten() {
            self.pointer(1, "FAMS", &xref('F', family));
        }
        for association in &person.associations {
            if association.associate >= data.people.len() {
                continue;
            }
            self.pointer(1, "ASSO", &xref('I', association.associate));
            let role = match self.version {
                Version::V7 => match association.role {
                    AssociationRole::Godparent => Some("GODP"),
                    AssociationRole::Witness => Some("WITN"),
                    AssociationRole::Friend => Some("FRIEND"),
                    _ => None,
                },
                Version::V551 => None,
            };
            match (self.version, role) {
                (Version::V551, _) => self.line(2, "RELA", &role_label(association)),
                (Version::V7, Some(role)) => self.line(2, "ROLE", role),
                (Version::V7, None) => {
                    self.line(2, "ROLE", "OTHER");
                    self.line(3, "PHRASE", &role_label(association));
                }
            }
        }
        self.note(1, &person.note);
        self.citations(1, &person.citations);
        let mut media = person.media.clone();
        if let Some(photo) = person.photo
            && !media.contains(&photo.media)
        {
            media.push(photo.media);
        }
        for item in media {
            if item >= self.media_paths.len() {
                continue;
            }
            self.pointer(1, "OBJE", &xref('O', item));
            if let Some(photo) = person.photo
                && photo.media == item
            {
                self.line(2, "_PRIM", "Y");
                if let Some(crop) = photo.crop {
                    self.line(2, "_CROP", &crop.as_text());
                }
            }
        }
    }

    /// A `NAME` with its parts. `kind` is None for the main name.
    fn name(
        &mut self,
        name: &NameFields,
        kind: Option<OtherNameKind>,
        date: Option<&DateValue>,
        citations: &[XCitation],
    ) {
        let mut value = name_value(name);
        if value.is_empty() && !name.nickname.trim().is_empty() {
            // An empty value would make the import drop the name.
            value = "//".to_string();
        }
        self.line(1, "NAME", &value);
        let given = words(&[&name.given, &name.patronymic]);
        self.some(2, "NPFX", &name.prefix);
        self.some(2, "GIVN", &given);
        self.some(2, "_PATR", &name.patronymic);
        self.some(2, "SURN", &name.surname);
        self.some(2, "NSFX", &name.suffix);
        self.some(2, "NICK", &name.nickname);
        if let Some(kind) = kind {
            let (v551, v7, phrase) = match kind {
                OtherNameKind::Birth => ("birth", "BIRTH", None),
                OtherNameKind::Married => ("married", "MARRIED", None),
                OtherNameKind::Alias => ("aka", "AKA", None),
                OtherNameKind::Adopted => ("adopted", "OTHER", Some("adopted")),
                OtherNameKind::Latin => ("latin", "OTHER", Some("latin")),
                OtherNameKind::Religious => ("religious", "OTHER", Some("religious")),
                OtherNameKind::Other => ("other", "OTHER", None),
            };
            match self.version {
                Version::V551 => self.line(2, "TYPE", v551),
                Version::V7 => {
                    self.line(2, "TYPE", v7);
                    if let Some(phrase) = phrase {
                        self.line(3, "PHRASE", phrase);
                    }
                }
            }
        }
        if let Some(date) = date {
            self.date(2, "_DATE", date);
        }
        self.citations(2, citations);
    }

    // -----------------------------------------------------------------------------
    // Events

    fn event(&mut self, event: &XEvent) {
        self.event_as(event, event.kind);
        // A marriage that is both civil and church is two MARR (spec 8.2.2).
        if event.both_rites {
            match event.kind {
                EventKind::CivilMarriage => self.event_as(event, EventKind::ChurchMarriage),
                EventKind::ChurchMarriage => self.event_as(event, EventKind::CivilMarriage),
                _ => {}
            }
        }
    }

    fn event_as(&mut self, event: &XEvent, kind: EventKind) {
        use EventKind as E;
        let description = event.description.trim();
        let bare = event.date.is_none() && event.place.is_none();
        let yes = if bare { "Y" } else { "" };
        // (tag, value, TYPE)
        let (tag, value, typed): (&str, String, String) = match kind {
            E::Birth => ("BIRT", yes.into(), description.into()),
            E::Baptism => ("BAPM", yes.into(), description.into()),
            E::Death => ("DEAT", yes.into(), description.into()),
            E::Burial => ("BURI", yes.into(), description.into()),
            E::Education => ("EDUC", description.into(), String::new()),
            E::Occupation => ("OCCU", description.into(), String::new()),
            E::Religion => ("RELI", description.into(), String::new()),
            E::Residence => ("RESI", String::new(), description.into()),
            E::Engagement => ("ENGA", yes.into(), description.into()),
            E::Divorce => ("DIV", yes.into(), description.into()),
            E::CivilMarriage | E::ChurchMarriage => {
                let marker = if kind == E::CivilMarriage {
                    "Civil"
                } else {
                    "Religious"
                };
                let typed = if description.is_empty() {
                    marker.to_string()
                } else {
                    format!("{marker}; {description}")
                };
                ("MARR", yes.into(), typed)
            }
            E::Migration | E::Military | E::Award | E::Separation | E::Other => {
                let name = match kind {
                    E::Other if !event.custom_kind.trim().is_empty() => {
                        event.custom_kind.trim().to_string()
                    }
                    kind => {
                        let (bg, en) = kind_label(kind);
                        self.label(bg, en).to_string()
                    }
                };
                ("EVEN", description.into(), name)
            }
        };
        self.line(1, tag, &value);
        self.some(2, "TYPE", &typed);
        if let Some(date) = &event.date {
            self.date(2, "DATE", date);
            // 5.5.1 has no TIME here, but the programs read it (spec 8.2.2).
            if let Some(time) = &event.time {
                self.line(3, "TIME", time);
            }
        }
        if let Some(date) = &event.registered {
            self.date(2, "_REGDATE", date);
        }
        if let Some(place) = &event.place {
            self.place(2, "PLAC", place);
        }
        self.note(2, &event.note);
        // For the programs that do not know _REGDATE.
        if let Some(date) = &event.registered {
            self.some(2, "NOTE", &registered_note(date, self.bulgarian));
        }
        self.citations(2, &event.citations);
        for &item in &event.media {
            if item < self.media_paths.len() {
                self.pointer(2, "OBJE", &xref('O', item));
            }
        }
    }

    fn date(&mut self, level: usize, tag: &str, date: &DateValue) {
        let (value, phrase) = dates::format(date, self.dialect());
        if value.is_empty() && phrase.is_none() {
            return;
        }
        self.line(level, tag, &value);
        if let Some(phrase) = phrase {
            self.some(level + 1, "PHRASE", &phrase);
        }
    }

    fn place(&mut self, level: usize, tag: &str, place: &XPlace) {
        if place.path.trim().is_empty() {
            return;
        }
        self.line(level, tag, place.path.trim());
        if let (Some(latitude), Some(longitude)) = (place.latitude, place.longitude) {
            self.line(level + 1, "MAP", "");
            self.line(level + 2, "LATI", &coordinate(latitude, 'N', 'S'));
            self.line(level + 2, "LONG", &coordinate(longitude, 'E', 'W'));
        }
    }

    // -----------------------------------------------------------------------------
    // Couples

    fn family(&mut self, index: usize, family: &XFamily, data: &TreeData) {
        self.record(&xref('F', index), "FAM");
        let sex = |partner: Option<usize>| partner.and_then(|p| data.people.get(p)).map(|p| p.sex);
        // HUSB is the man in a couple of a man and a woman (spec 8.2.2).
        let swap =
            sex(family.partner1) == Some(Sex::Female) && sex(family.partner2) == Some(Sex::Male);
        let (husband, wife) = if swap {
            (family.partner2, family.partner1)
        } else {
            (family.partner1, family.partner2)
        };
        let married = family.events.iter().any(|event| {
            matches!(
                event.kind,
                EventKind::CivilMarriage | EventKind::ChurchMarriage
            )
        });
        let implied = if married {
            FamilyKind::Marriage
        } else {
            FamilyKind::Unknown
        };
        if family.kind != implied {
            let kind = match family.kind {
                FamilyKind::Marriage => "MARRIAGE",
                FamilyKind::CivilUnion => "CIVIL_UNION",
                FamilyKind::Cohabitation => "COHABITATION",
                FamilyKind::Unknown => "UNKNOWN",
            };
            self.line(1, "_TYPE", kind);
        }
        if let Some(husband) = husband {
            self.pointer(1, "HUSB", &xref('I', husband));
        }
        if let Some(wife) = wife {
            self.pointer(1, "WIFE", &xref('I', wife));
        }
        for child in &family.children {
            self.pointer(1, "CHIL", &xref('I', child.person));
            let (father, mother) = if swap {
                (child.relation2, child.relation1)
            } else {
                (child.relation1, child.relation2)
            };
            let special = |relation: ChildRelation| {
                matches!(relation, ChildRelation::Step | ChildRelation::Unknown)
            };
            if father != mother || special(father) {
                self.line(2, "_FREL", relation_word(father));
                self.line(2, "_MREL", relation_word(mother));
            }
            let (father, mother) = if swap {
                (child.inherit2, child.inherit1)
            } else {
                (child.inherit1, child.inherit2)
            };
            for (tag, inherit) in [("_FCLAN", father), ("_MCLAN", mother)] {
                match inherit {
                    ClanInherit::On => self.line(2, tag, "Y"),
                    ClanInherit::Off => self.line(2, tag, "N"),
                    ClanInherit::Auto => {}
                }
            }
        }
        for event in &family.events {
            self.event(event);
        }
        self.note(1, &family.note);
        self.citations(1, &family.citations);
        for &item in &family.media {
            if item < self.media_paths.len() {
                self.pointer(1, "OBJE", &xref('O', item));
            }
        }
    }

    // -----------------------------------------------------------------------------
    // Sources, notes, media

    fn citations(&mut self, level: usize, citations: &[XCitation]) {
        for citation in citations {
            self.pointer(level, "SOUR", &xref('S', citation.source));
            self.some(level + 1, "PAGE", &citation.page);
            if let Some(date) = &citation.date {
                self.line(level + 1, "DATA", "");
                self.date(level + 2, "DATE", date);
            }
            if let Some(reliability) = citation.reliability {
                self.line(level + 1, "QUAY", &reliability.min(3).to_string());
            }
            self.some(level + 1, "NOTE", &citation.note);
        }
    }

    /// A formatted note as plain text, by paragraphs.
    fn note(&mut self, level: usize, note: &str) {
        if note.trim().is_empty() {
            return;
        }
        let text = html::to_text(note);
        self.some(level, "NOTE", &text);
    }

    fn source(&mut self, index: usize, source: &XSource) {
        self.record(&xref('S', index), "SOUR");
        self.some(1, "TITL", &source.title);
        self.some(1, "AUTH", &source.author);
        self.some(1, "PUBL", &source.publication);
        if let Some(repository) = source.repository {
            self.pointer(1, "REPO", &xref('R', repository));
        }
        self.note(1, &source.note);
        for &item in &source.media {
            if item < self.media_paths.len() {
                self.pointer(1, "OBJE", &xref('O', item));
            }
        }
    }

    fn repository(&mut self, index: usize, repository: &XRepository) {
        self.record(&xref('R', index), "REPO");
        self.line(1, "NAME", repository.name.trim());
        self.some(1, "ADDR", &repository.address);
        self.note(1, &repository.note);
    }

    fn media(&mut self, index: usize, media: &XMedia) {
        let Some(path) = self.media_paths.get(index).cloned() else {
            return;
        };
        self.record(&xref('O', index), "OBJE");
        self.line(1, "FILE", &path);
        let extension = media
            .file_name
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_lowercase())
            .unwrap_or_default();
        let (type_551, type_7) = match media.kind {
            MediaKind::Photo => ("photo", "PHOTO"),
            MediaKind::Document => ("manuscript", "MANUSCRIPT"),
            MediaKind::Audio => ("audio", "AUDIO"),
            MediaKind::Video => ("video", "VIDEO"),
            MediaKind::Other => ("electronic", "ELECTRONIC"),
        };
        match self.version {
            Version::V551 => {
                let form = if extension.is_empty() {
                    "bin"
                } else {
                    &extension
                };
                self.line(2, "FORM", form);
                self.line(3, "TYPE", type_551);
            }
            Version::V7 => {
                let mime = crate::tree::media::mime_for_extension(&extension);
                self.line(2, "FORM", mime);
                self.line(3, "MEDI", type_7);
            }
        }
        self.some(2, "TITL", &media.title);
        if let Some(date) = &media.date {
            self.date(1, "_DATE", date);
        }
        if let Some(place) = &media.place {
            self.place(1, "_PLACE", place);
        }
        self.some(1, "_DESC", &media.description);
        self.note(1, &media.note);
    }
}

/// The note that says in words when a birth was registered. The import drops a note with
/// the same text (spec 8.1.2). The brackets are left out of a free text as in the `DATE`
/// of 5.5.1, so that both versions give the same note.
pub(super) fn registered_note(date: &DateValue, bulgarian: bool) -> String {
    let (value, phrase) = dates::format(date, Dialect::V7);
    let text = phrase.map_or(value, |phrase| phrase.replace(['(', ')'], ""));
    let text = text.trim();
    if text.is_empty() {
        return String::new();
    }
    let label = if bulgarian {
        "записан на"
    } else {
        "registered on"
    };
    format!("{label} {text}")
}

/// The value of a `NAME`: "Д-р Иван Петров /Желев/ мл.".
fn name_value(name: &NameFields) -> String {
    let surname = name.surname.trim();
    let surname = if surname.is_empty() {
        String::new()
    } else {
        format!("/{surname}/")
    };
    words(&[
        &name.prefix,
        &name.given,
        &name.patronymic,
        &surname,
        &name.suffix,
    ])
}

fn words(parts: &[&str]) -> String {
    parts
        .iter()
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The names of the event kinds, as the app shows them; the import knows them too.
pub fn kind_label(kind: EventKind) -> (&'static str, &'static str) {
    use EventKind as E;
    match kind {
        E::Birth => ("Раждане", "Birth"),
        E::Baptism => ("Кръщене", "Baptism"),
        E::Death => ("Смърт", "Death"),
        E::Burial => ("Погребение", "Burial"),
        E::Education => ("Образование", "Education"),
        E::Occupation => ("Професия", "Occupation"),
        E::Residence => ("Местоживеене", "Residence"),
        E::Migration => ("Преселване", "Migration"),
        E::Military => ("Военна служба", "Military service"),
        E::Religion => ("Религия", "Religion"),
        E::Award => ("Награда", "Award"),
        E::Engagement => ("Годеж", "Engagement"),
        E::CivilMarriage => ("Граждански брак", "Civil marriage"),
        E::ChurchMarriage => ("Църковен брак", "Church wedding"),
        E::Separation => ("Раздяла", "Separation"),
        E::Divorce => ("Развод", "Divorce"),
        E::Other => ("Друго", "Other"),
    }
}

fn relation_word(relation: ChildRelation) -> &'static str {
    match relation {
        ChildRelation::Biological => "Natural",
        ChildRelation::Adopted => "Adopted",
        ChildRelation::Step => "Step",
        ChildRelation::Foster => "Foster",
        ChildRelation::Unknown => "Unknown",
    }
}

/// 42.123456 → "N42.123456"; -1.5 → "S1.5".
fn coordinate(value: f64, positive: char, negative: char) -> String {
    let letter = if value < 0.0 { negative } else { positive };
    let number = format!("{:.6}", value.abs());
    let number = number.trim_end_matches('0').trim_end_matches('.');
    format!("{letter}{number}")
}

/// Where to cut a value so that the first part has at most `max` bytes, at a character
/// boundary and, if it can be, not next to a space (some programs trim lines).
fn split_point(value: &str, max: usize) -> usize {
    if value.len() <= max {
        return value.len();
    }
    let mut cut = max;
    while !value.is_char_boundary(cut) {
        cut -= 1;
    }
    let fallback = cut;
    let space_around = |at: usize| {
        value[..at].ends_with(char::is_whitespace) || value[at..].starts_with(char::is_whitespace)
    };
    while cut > max / 2 && space_around(cut) {
        cut -= 1;
        while !value.is_char_boundary(cut) {
            cut -= 1;
        }
    }
    if space_around(cut) { fallback } else { cut }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gedcom::lines::parse;

    fn options(version: Version) -> WriteOptions<'static> {
        WriteOptions {
            version,
            bulgarian: true,
            media_paths: &[],
            file_name: "дърво.ged",
            now: (2026, 12, 5, 21, 30, 0),
        }
    }

    #[test]
    fn long_lines_and_breaks() {
        let mut writer = Writer {
            out: String::new(),
            version: Version::V551,
            bulgarian: true,
            media_paths: &[],
        };
        let long = "дума ".repeat(80);
        writer.line(1, "NOTE", &format!("{}\nвтори ред @ имейл", long.trim()));
        let (records, odd) = parse(&format!("0 @N1@ NOTE\r\n{}", writer.out));
        assert!(odd.is_empty());
        assert_eq!(
            records[0].children[0].value,
            format!("{}\nвтори ред @ имейл", long.trim())
        );
        for line in writer.out.lines() {
            assert!(line.len() <= 255, "{line}");
        }
        assert!(writer.out.contains("CONC"));
        assert!(writer.out.contains("@@ имейл"));
    }

    #[test]
    fn version_7_escapes_only_a_leading_at() {
        let mut writer = Writer {
            out: String::new(),
            version: Version::V7,
            bulgarian: true,
            media_paths: &[],
        };
        writer.line(1, "NOTE", "@me and a@b");
        assert_eq!(writer.out, "1 NOTE @@me and a@b\r\n");
    }

    #[test]
    fn headers() {
        let text = write(&TreeData::default(), &options(Version::V551));
        assert!(text.starts_with("0 HEAD\r\n1 GEDC\r\n2 VERS 5.5.1\r\n"));
        assert!(text.contains("1 CHAR UTF-8\r\n"));
        assert!(text.contains("0 @U1@ SUBM\r\n"));
        assert!(text.contains("1 DATE 5 DEC 2026\r\n2 TIME 21:30:00\r\n"));
        assert!(text.ends_with("0 TRLR\r\n"));
        // The note for the tree is in the header, before the submitter record.
        let noted = TreeData {
            note: "<p>Родът на Желеви</p>".into(),
            ..TreeData::default()
        };
        let text = write(&noted, &options(Version::V551));
        assert!(text.contains("1 LANG Bulgarian\r\n1 NOTE Родът на Желеви\r\n0 @U1@ SUBM\r\n"));
        let text = write(&TreeData::default(), &options(Version::V7));
        assert!(text.starts_with("\u{feff}0 HEAD\r\n1 GEDC\r\n2 VERS 7.0\r\n"));
        assert!(!text.contains("SUBM"));
        assert!(!text.contains("CHAR"));
    }

    #[test]
    fn coordinates_and_split_points() {
        assert_eq!(coordinate(42.5, 'N', 'S'), "N42.5");
        assert_eq!(coordinate(-23.25, 'E', 'W'), "W23.25");
        assert_eq!(coordinate(0.0, 'N', 'S'), "N0");
        let text = "аб вг";
        assert_eq!(split_point(text, 100), text.len());
        let cut = split_point("абвгд ежз", 7);
        assert!("абвгд ежз".is_char_boundary(cut));
    }
}
