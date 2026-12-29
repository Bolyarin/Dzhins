//! The data of the PDF reports (spec 7.4). The UI lays it out in its language.

use super::TreeFile;
use super::charts::{MAX_GENERATIONS, chart_parents};
use super::clans::{all_clans, holders};
use super::dates::DateValue;
use super::events::{EventData, EventKind, PlaceRef};
use super::families::{
    ChildRelation, FamilyKind, PersonBrief, SiblingBrief, child_rows, couples_by_date, partners_of,
    person_brief, sort_by_birth,
};
use super::people::{NameFields, OtherNameKind, Sex, person_exists, person_missing};
use super::places::place_title;
use super::sources::{CitationData, NamedRef};
use crate::error::AppResult;
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashSet;

/// An event with the full title of its place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportEvent {
    pub kind: EventKind,
    pub custom_kind: String,
    pub date: Option<DateValue>,
    /// "HH:MM" of an exact date.
    pub time: Option<String>,
    /// When a birth was registered.
    pub registered: Option<DateValue>,
    /// A marriage that is both civil and church.
    pub both_rites: bool,
    /// "Баня, Пловдив, България", or "".
    pub place: String,
    pub description: String,
}

/// A person with events: all of them in a profile, else birth, baptism, death and
/// burial.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportPerson {
    pub person: PersonBrief,
    pub events: Vec<ReportEvent>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportName {
    pub kind: OtherNameKind,
    pub name: NameFields,
    pub date: Option<DateValue>,
}

/// A source cited for the person, an event or a name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSource {
    pub title: String,
    pub page: String,
}

/// A clan of the person.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportClan {
    pub name: String,
    /// The description: plain text, empty for none.
    pub note: String,
    /// Whom it comes from down the father line; none when given by hand.
    pub founder: Option<PersonBrief>,
}

/// A couple of the person in a profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileCouple {
    pub family: i64,
    pub kind: FamilyKind,
    pub partner: Option<PersonBrief>,
    pub events: Vec<ReportEvent>,
    /// By birth.
    pub children: Vec<PersonBrief>,
}

/// Everything about one person (spec 7.4, "Профил").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileReport {
    pub person: ReportPerson,
    pub other_names: Vec<ReportName>,
    /// By id (the UI sorts them).
    pub clans: Vec<ReportClan>,
    pub parents: Vec<PersonBrief>,
    /// By birth.
    pub siblings: Vec<SiblingBrief>,
    /// By date.
    pub couples: Vec<ProfileCouple>,
    /// A formatted note (HTML; "" for none).
    pub note: String,
    /// Each source and page once, in the order first cited.
    pub sources: Vec<ReportSource>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetPartner {
    pub person: ReportPerson,
    /// The father first.
    pub parents: Vec<PersonBrief>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetChild {
    pub person: ReportPerson,
    /// How the child is related to each partner of the sheet's couple.
    pub relations: [ChildRelation; 2],
    /// The child's partners, by date.
    pub partners: Vec<PersonBrief>,
}

/// A couple and their children (spec 7.4, "Семеен лист").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyReport {
    pub family: i64,
    pub kind: FamilyKind,
    pub partners: Vec<SheetPartner>,
    pub events: Vec<ReportEvent>,
    /// By birth.
    pub children: Vec<SheetChild>,
    pub note: String,
}

/// A person of an ancestor list with their number (spec 7.4, "Предци").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AncestorEntry {
    /// 1 for the person; the father of n is 2n and the mother 2n + 1.
    pub number: u64,
    pub person: ReportPerson,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DescendantCouple {
    pub family: i64,
    pub partner: Option<ReportPerson>,
    pub events: Vec<ReportEvent>,
    /// By birth; empty after the last generation.
    pub children: Vec<DescendantReport>,
}

/// A person with their couples and children, generation by generation (spec 7.4,
/// "Потомци").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DescendantReport {
    pub person: ReportPerson,
    /// By date.
    pub couples: Vec<DescendantCouple>,
    /// The report stops here, but the person has children.
    pub has_more: bool,
}

const VITAL: [EventKind; 4] = [
    EventKind::Birth,
    EventKind::Baptism,
    EventKind::Death,
    EventKind::Burial,
];

fn report_event(conn: &Connection, event: &EventData) -> AppResult<ReportEvent> {
    let place = match &event.place {
        Some(PlaceRef::Id(id)) => place_title(conn, *id)?,
        Some(PlaceRef::New(text)) => text.clone(),
        None => String::new(),
    };
    Ok(ReportEvent {
        kind: event.kind,
        custom_kind: event.custom_kind.clone(),
        date: event.date.clone(),
        time: event.time.clone(),
        registered: event.registered.clone(),
        both_rites: event.both_rites,
        place,
        description: event.description.clone(),
    })
}

fn report_events<'a>(
    conn: &Connection,
    events: impl IntoIterator<Item = &'a EventData>,
) -> AppResult<Vec<ReportEvent>> {
    events
        .into_iter()
        .map(|event| report_event(conn, event))
        .collect()
}

fn source_title(conn: &Connection, source: &NamedRef) -> AppResult<String> {
    Ok(match source {
        NamedRef::Id(id) => conn
            .prepare_cached("SELECT title FROM source WHERE id = ?1")?
            .query_row([id], |row| row.get(0))
            .optional()?
            .unwrap_or_default(),
        NamedRef::New(title) => title.clone(),
    })
}

/// The other partner of a couple.
fn partner_of(conn: &Connection, family: i64, person: i64) -> AppResult<Option<i64>> {
    Ok(partners_of(conn, family)?
        .into_iter()
        .flatten()
        .find(|&id| id != person))
}

impl TreeFile {
    fn report_person(&self, id: i64, all_events: bool) -> AppResult<ReportPerson> {
        let person = self.get_person(id)?;
        let events = report_events(
            &self.conn,
            person
                .data
                .events
                .iter()
                .filter(|event| all_events || VITAL.contains(&event.kind)),
        )?;
        Ok(ReportPerson {
            person: person_brief(&self.conn, id)?,
            events,
        })
    }

    fn briefs(&self, ids: impl IntoIterator<Item = i64>) -> AppResult<Vec<PersonBrief>> {
        ids.into_iter()
            .map(|id| person_brief(&self.conn, id))
            .collect()
    }

    /// Everything about one person (spec 7.4).
    pub fn report_profile(&self, id: i64) -> AppResult<ProfileReport> {
        let conn = &self.conn;
        let data = self.get_person(id)?.data;
        let family = self.person_family(id)?;

        let mut parents: Vec<PersonBrief> = Vec::new();
        for couple in &family.parents {
            for parent in [&couple.partner1, &couple.partner2].into_iter().flatten() {
                if !parents.iter().any(|known| known.id == parent.id) {
                    parents.push(parent.clone());
                }
            }
        }
        let mut couples = Vec::new();
        for couple in &family.couples {
            let partner = [&couple.partner1, &couple.partner2]
                .into_iter()
                .flatten()
                .find(|partner| partner.id != id)
                .cloned();
            couples.push(ProfileCouple {
                family: couple.id,
                kind: couple.kind,
                partner,
                events: report_events(conn, &self.get_family(couple.id)?.data.events)?,
                children: couple
                    .children
                    .iter()
                    .map(|child| child.person.clone())
                    .collect(),
            });
        }

        let citations: Vec<&CitationData> = data
            .citations
            .iter()
            .chain(&data.name_citations)
            .chain(data.other_names.iter().flat_map(|name| &name.citations))
            .chain(data.events.iter().flat_map(|event| &event.citations))
            .collect();
        let mut seen = HashSet::new();
        let mut sources = Vec::new();
        for citation in citations {
            let source = ReportSource {
                title: source_title(conn, &citation.source)?,
                page: citation.page.clone(),
            };
            if seen.insert((source.title.clone(), source.page.clone())) {
                sources.push(source);
            }
        }

        let held = holders(conn)?.remove(&id).unwrap_or_default();
        let mut clans = Vec::new();
        for clan in all_clans(conn)? {
            if let Some(held) = held.iter().find(|held| held.clan_id == clan.id) {
                clans.push(ReportClan {
                    name: clan.data.name,
                    note: clan.data.note,
                    founder: held
                        .founder
                        .map(|founder| person_brief(conn, founder))
                        .transpose()?,
                });
            }
        }

        Ok(ProfileReport {
            person: ReportPerson {
                person: family.person,
                events: report_events(conn, &data.events)?,
            },
            other_names: data
                .other_names
                .iter()
                .map(|name| ReportName {
                    kind: name.kind,
                    name: name.name.clone(),
                    date: name.date.clone(),
                })
                .collect(),
            clans,
            parents,
            siblings: family.siblings,
            couples,
            note: data.note,
            sources,
        })
    }

    /// A couple and their children (spec 7.4).
    pub fn report_family(&self, family: i64) -> AppResult<FamilyReport> {
        let conn = &self.conn;
        let data = self.get_family(family)?.data;
        let mut partners = Vec::new();
        for id in [data.partner1, data.partner2].into_iter().flatten() {
            partners.push(SheetPartner {
                person: self.report_person(id, false)?,
                parents: self.briefs(chart_parents(conn, id)?)?,
            });
        }
        let mut children = Vec::new();
        for child in &data.children {
            let mut child_partners = Vec::new();
            for couple in couples_by_date(conn, child.person_id)? {
                if let Some(partner) = partner_of(conn, couple, child.person_id)? {
                    child_partners.push(partner);
                }
            }
            children.push(SheetChild {
                person: self.report_person(child.person_id, false)?,
                relations: [child.relation1, child.relation2],
                partners: self.briefs(child_partners)?,
            });
        }
        Ok(FamilyReport {
            family,
            kind: data.kind,
            partners,
            events: report_events(conn, &data.events)?,
            children,
            note: data.note,
        })
    }

    /// The ancestors of a person, numbered, `generations` deep with the person
    /// (spec 7.4).
    pub fn report_ancestors(&self, person: i64, generations: u32) -> AppResult<Vec<AncestorEntry>> {
        let conn = &self.conn;
        if !person_exists(conn, person)? {
            return Err(person_missing(person));
        }
        let generations = generations.clamp(1, MAX_GENERATIONS);
        let mut entries = Vec::new();
        let mut level = vec![(1u64, person)];
        for generation in 1..=generations {
            let mut next = Vec::new();
            for (number, id) in level {
                entries.push(AncestorEntry {
                    number,
                    person: self.report_person(id, false)?,
                });
                if generation == generations {
                    continue;
                }
                match chart_parents(conn, id)?.as_slice() {
                    [] => {}
                    [only] => {
                        let female = person_brief(conn, *only)?.sex == Sex::Female;
                        next.push((2 * number + u64::from(female), *only));
                    }
                    [first, second, ..] => {
                        next.push((2 * number, *first));
                        next.push((2 * number + 1, *second));
                    }
                }
            }
            level = next;
        }
        entries.sort_by_key(|entry| entry.number);
        Ok(entries)
    }

    /// The descendants of a person with their couples, `generations` deep with the
    /// person (spec 7.4).
    pub fn report_descendants(&self, person: i64, generations: u32) -> AppResult<DescendantReport> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        self.descendant_report(person, generations.clamp(1, MAX_GENERATIONS))
    }

    fn descendant_report(&self, person: i64, left: u32) -> AppResult<DescendantReport> {
        let conn = &self.conn;
        let mut couples = Vec::new();
        let mut has_more = false;
        for couple in couples_by_date(conn, person)? {
            let mut rows = child_rows(conn, couple)?;
            sort_by_birth(conn, &mut rows, |row| (row.person, row.link))?;
            has_more |= left <= 1 && !rows.is_empty();
            let children = if left <= 1 {
                Vec::new()
            } else {
                rows.iter()
                    .map(|row| self.descendant_report(row.person, left - 1))
                    .collect::<AppResult<_>>()?
            };
            couples.push(DescendantCouple {
                family: couple,
                partner: partner_of(conn, couple, person)?
                    .map(|id| self.report_person(id, false))
                    .transpose()?,
                events: report_events(conn, &self.get_family(couple)?.data.events)?,
                children,
            });
        }
        Ok(DescendantReport {
            person: self.report_person(person, false)?,
            couples,
            has_more,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::clans::ClanData;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::families::{NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};

    fn event(kind: EventKind, in_year: i32, place: Option<&str>) -> EventData {
        EventData {
            date: Some(date(DateKind::Plain, year(in_year))),
            place: place.map(|p| PlaceRef::New(p.to_string())),
            ..EventData::new(kind)
        }
    }

    fn someone(given: &str, sex: Sex, born: i32) -> PersonData {
        let mut data = person(given, "Петров");
        data.sex = sex;
        data.events = vec![
            event(EventKind::Birth, born, Some("Баня, България")),
            event(EventKind::Occupation, born + 20, None),
        ];
        data
    }

    fn add(tree: &mut TreeFile, to: i64, kind: RelativeKind, data: PersonData) -> i64 {
        tree.add_relative(
            to,
            NewRelative {
                kind,
                person: RelativeRef::New(Box::new(data)),
                family_id: None,
                relation: ChildRelation::Biological,
            },
        )
        .unwrap()
    }

    fn given(person: &ReportPerson) -> &str {
        &person.person.name.given
    }

    /// Иван, his parents Георги and Мара, his grandfather Петко (Георги's father) and
    /// his grandmother Вела (Мара's mother); his wife Елена and their children Анна
    /// and Стоян, and Анна's son Васил.
    fn family_tree() -> (tempfile::TempDir, TreeFile, [i64; 8]) {
        let (dir, mut tree) = new_tree();
        let ivan = tree
            .create_person(someone("Иван", Sex::Male, 1890))
            .unwrap();
        let georgi = add(
            &mut tree,
            ivan,
            RelativeKind::Father,
            someone("Георги", Sex::Male, 1860),
        );
        let mara = add(
            &mut tree,
            ivan,
            RelativeKind::Mother,
            someone("Мара", Sex::Female, 1865),
        );
        add(
            &mut tree,
            georgi,
            RelativeKind::Father,
            someone("Петко", Sex::Male, 1830),
        );
        add(
            &mut tree,
            mara,
            RelativeKind::Mother,
            someone("Вела", Sex::Female, 1840),
        );
        let elena = add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            someone("Елена", Sex::Female, 1895),
        );
        let couple = couples_by_date(&tree.conn, ivan).unwrap()[0];
        let mut data = tree.get_family(couple).unwrap().data;
        data.events.push(event(
            EventKind::ChurchMarriage,
            1919,
            Some("Баня, България"),
        ));
        tree.update_family(couple, data).unwrap();
        let stoyan = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            someone("Стоян", Sex::Male, 1925),
        );
        let anna = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            someone("Анна", Sex::Female, 1920),
        );
        let vasil = add(
            &mut tree,
            anna,
            RelativeKind::Child,
            someone("Васил", Sex::Male, 1945),
        );
        (
            dir,
            tree,
            [ivan, georgi, mara, elena, couple, anna, stoyan, vasil],
        )
    }

    #[test]
    fn a_profile_has_all_events_relatives_couples_and_sources() {
        let (_dir, mut tree, [ivan, _, _, _, couple, ..]) = family_tree();
        let mut data = tree.get_person(ivan).unwrap().data;
        for page in ["с. 12", "с. 12", "с. 40"] {
            data.citations.push(CitationData {
                id: None,
                source: NamedRef::New("Регистър на ражданията".to_string()),
                page: page.to_string(),
                date: None,
                reliability: None,
                note: String::new(),
            });
        }
        data.note = "<p>Учител в Баня.</p>".to_string();
        tree.update_person(ivan, data).unwrap();

        let report = tree.report_profile(ivan).unwrap();
        assert_eq!(given(&report.person), "Иван");
        let kinds: Vec<_> = report.person.events.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, vec![EventKind::Birth, EventKind::Occupation]);
        assert_eq!(report.person.events[0].place, "Баня, България");
        let names = |people: &[PersonBrief]| -> Vec<String> {
            people.iter().map(|p| p.name.given.clone()).collect()
        };
        assert_eq!(names(&report.parents), vec!["Георги", "Мара"]);
        assert_eq!(report.couples.len(), 1);
        let first = &report.couples[0];
        assert_eq!(first.family, couple);
        assert_eq!(first.partner.as_ref().unwrap().name.given, "Елена");
        assert_eq!(first.events[0].kind, EventKind::ChurchMarriage);
        assert_eq!(names(&first.children), vec!["Анна", "Стоян"]);
        assert_eq!(report.note, "<p>Учител в Баня.</p>");
        // The same source and page once.
        assert_eq!(
            report
                .sources
                .iter()
                .map(|s| s.page.as_str())
                .collect::<Vec<_>>(),
            vec!["с. 12", "с. 40"]
        );
        assert!(tree.report_profile(9999).is_err());
    }

    #[test]
    fn a_profile_names_the_clans_and_whom_they_come_from() {
        let (_dir, mut tree, [ivan, georgi, ..]) = family_tree();
        assert!(tree.report_profile(ivan).unwrap().clans.is_empty());
        for (name, note, person) in [
            ("Петрови", "от Петър\nи <b>Баня</b>", georgi),
            ("Иванови", "", ivan),
        ] {
            let clan = ClanData {
                name: name.to_string(),
                color: "red".to_string(),
                note: note.to_string(),
            };
            tree.create_clan(clan, Some(person)).unwrap();
        }
        let clans: Vec<_> = tree
            .report_profile(ivan)
            .unwrap()
            .clans
            .into_iter()
            .map(|clan| {
                let founder = clan.founder.map(|founder| founder.name.given);
                (clan.name, clan.note, founder)
            })
            .collect();
        assert_eq!(
            clans,
            vec![
                (
                    "Петрови".to_string(),
                    "от Петър\nи <b>Баня</b>".to_string(),
                    Some("Георги".to_string())
                ),
                ("Иванови".to_string(), String::new(), None),
            ]
        );
    }

    #[test]
    fn a_family_sheet_has_the_partners_their_parents_and_the_children() {
        let (_dir, tree, [_, _, _, _, couple, ..]) = family_tree();
        let sheet = tree.report_family(couple).unwrap();
        let partners: Vec<_> = sheet.partners.iter().map(|p| given(&p.person)).collect();
        assert_eq!(partners, vec!["Иван", "Елена"]);
        let ivan = &sheet.partners[0];
        assert_eq!(
            ivan.parents
                .iter()
                .map(|p| p.name.given.as_str())
                .collect::<Vec<_>>(),
            vec!["Георги", "Мара"]
        );
        // Only the vital events.
        assert_eq!(
            ivan.person
                .events
                .iter()
                .map(|e| e.kind)
                .collect::<Vec<_>>(),
            vec![EventKind::Birth]
        );
        assert_eq!(sheet.events[0].kind, EventKind::ChurchMarriage);
        let children: Vec<_> = sheet.children.iter().map(|c| given(&c.person)).collect();
        assert_eq!(children, vec!["Анна", "Стоян"]);
        assert!(sheet.children.iter().all(|c| c.partners.is_empty()));
        assert!(tree.report_family(9999).is_err());
    }

    #[test]
    fn ancestors_are_numbered_and_descendants_go_couple_by_couple() {
        let (_dir, tree, [ivan, ..]) = family_tree();
        let ancestors = tree.report_ancestors(ivan, 3).unwrap();
        let numbered: Vec<_> = ancestors
            .iter()
            .map(|a| (a.number, given(&a.person)))
            .collect();
        // Вела is Мара's mother: 2 × 3 + 1.
        assert_eq!(
            numbered,
            vec![
                (1, "Иван"),
                (2, "Георги"),
                (3, "Мара"),
                (4, "Петко"),
                (7, "Вела")
            ]
        );
        assert_eq!(tree.report_ancestors(ivan, 1).unwrap().len(), 1);

        let report = tree.report_descendants(ivan, 2).unwrap();
        assert_eq!(given(&report.person), "Иван");
        assert!(!report.has_more);
        let couple = &report.couples[0];
        assert_eq!(given(couple.partner.as_ref().unwrap()), "Елена");
        let children: Vec<_> = couple.children.iter().map(|c| given(&c.person)).collect();
        assert_eq!(children, vec!["Анна", "Стоян"]);
        // Анна's son is past the last generation.
        let anna = &couple.children[0];
        assert!(anna.has_more && anna.couples[0].children.is_empty());
        let deeper = tree.report_descendants(ivan, 3).unwrap();
        assert_eq!(
            given(&deeper.couples[0].children[0].couples[0].children[0].person),
            "Васил"
        );
        assert!(tree.report_descendants(9999, 3).is_err());
    }

    #[test]
    fn a_profile_has_the_details_of_the_events() {
        let (_dir, mut tree, [ivan, _, _, _, couple, ..]) = family_tree();
        let registered = Some(date(DateKind::Plain, year(1891)));
        let mut data = tree.get_person(ivan).unwrap().data;
        data.events[0].date = Some(date(DateKind::Plain, on(1890, 3, 5)));
        data.events[0].time = Some("14:30".into());
        data.events[0].registered = registered.clone();
        tree.update_person(ivan, data).unwrap();
        let mut family = tree.get_family(couple).unwrap().data;
        family.events[0].both_rites = true;
        tree.update_family(couple, family).unwrap();

        let report = tree.report_profile(ivan).unwrap();
        let birth = &report.person.events[0];
        assert_eq!(birth.time.as_deref(), Some("14:30"));
        assert_eq!(birth.registered, registered);
        assert_eq!(report.couples[0].events.len(), 1);
        assert!(report.couples[0].events[0].both_rites);
    }
}
