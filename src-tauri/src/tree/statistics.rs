//! Statistics of the whole tree (spec 6.16).

use super::TreeFile;
use super::clans::{all_clans, holders};
use super::dates::{Calendar, date_of_day, whole_years};
use super::families::PersonBrief;
use super::people::{Sex, all_briefs};
use crate::error::AppResult;
use rusqlite::Connection;
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};

/// How many names each list has.
const TOP_NAMES: usize = 10;
/// How many of the longest-lived people are shown.
const OLDEST: usize = 5;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SexCounts {
    pub male: u32,
    pub female: u32,
    pub other: u32,
    pub unknown: u32,
}

/// A name and how many people have it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameCount {
    /// The name; for a surname with both forms in the tree, the male form first
    /// ("Петров", "Петрова").
    pub forms: Vec<String>,
    pub count: u32,
}

/// An average age at death.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Average {
    /// In years, to one decimal.
    pub years: f64,
    /// Of how many people.
    pub people: u32,
}

/// The average age at death of the people born in a century.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CenturyAverage {
    /// The first year of the century: 1800 for 1800–1899.
    pub from: i32,
    pub average: Average,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LongLife {
    pub person: PersonBrief,
    /// Age at death.
    pub years: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecadeCount {
    /// The first year of the decade: 1890 for 1890–1899.
    pub from: i32,
    pub count: u32,
}

/// A clan and how many people have it (spec 5.13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClanCount {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub people: u32,
    pub men: u32,
    pub women: u32,
    pub living: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Statistics {
    pub people: u32,
    pub by_sex: SexCounts,
    pub living: u32,
    pub deceased: u32,
    /// Couples with at least one partner.
    pub couples: u32,
    /// Children per couple, to one decimal (none without couples).
    pub children_per_couple: Option<f64>,
    pub places: u32,
    pub sources: u32,
    pub media: u32,
    pub male_names: Vec<NameCount>,
    pub female_names: Vec<NameCount>,
    pub surnames: Vec<NameCount>,
    pub lifespan: Option<Average>,
    pub male_lifespan: Option<Average>,
    pub female_lifespan: Option<Average>,
    /// From the earliest century on, only centuries with someone in them.
    pub lifespan_by_century: Vec<CenturyAverage>,
    pub oldest: Vec<LongLife>,
    /// Every decade from the earliest birth to the latest, empty ones included.
    pub births_by_decade: Vec<DecadeCount>,
    /// Every clan, also one that nobody has, by id (the UI sorts them). A person with
    /// two clans counts in both.
    pub clans: Vec<ClanCount>,
    pub without_clan: u32,
}

fn one_decimal(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn average(years: impl Iterator<Item = i64>) -> Option<Average> {
    let (sum, people) = years.fold((0i64, 0u32), |(sum, n), y| (sum + y, n + 1));
    (people > 0).then(|| Average {
        years: one_decimal(sum as f64 / f64::from(people)),
        people,
    })
}

/// The most frequent names, by count and then alphabetically.
fn top(counts: HashMap<Vec<String>, u32>) -> Vec<NameCount> {
    let mut names: Vec<NameCount> = counts
        .into_iter()
        .map(|(forms, count)| NameCount { forms, count })
        .collect();
    names.sort_by(|a, b| {
        (Reverse(a.count), a.forms[0].to_lowercase())
            .cmp(&(Reverse(b.count), b.forms[0].to_lowercase()))
    });
    names.truncate(TOP_NAMES);
    names
}

/// The male form of a female surname: "Петрова" → "Петров", "Петровска" → "Петровски".
fn male_form(surname: &str) -> Option<String> {
    const ENDINGS: [(&str, &str); 10] = [
        ("ова", "ов"),
        ("ева", "ев"),
        ("ина", "ин"),
        ("ска", "ски"),
        ("цка", "цки"),
        ("ova", "ov"),
        ("eva", "ev"),
        ("ina", "in"),
        ("ska", "ski"),
        ("cka", "cki"),
    ];
    ENDINGS.iter().find_map(|(female, male)| {
        surname
            .strip_suffix(female)
            .filter(|stem| !stem.is_empty())
            .map(|stem| format!("{stem}{male}"))
    })
}

/// The surnames, the female form counted with the male one when both are in the tree.
fn surname_counts(surnames: HashMap<String, u32>) -> HashMap<Vec<String>, u32> {
    let mut merged: HashMap<Vec<String>, u32> = HashMap::new();
    for (surname, count) in &surnames {
        match male_form(surname).filter(|male| surnames.contains_key(male)) {
            Some(male) => {
                let both = surnames[&male] + count;
                merged.remove(&vec![male.clone()]);
                merged.insert(vec![male, surname.clone()], both);
            }
            None => {
                // The male form of a pair is counted with its female form.
                let paired = surnames
                    .keys()
                    .any(|other| male_form(other).as_deref() == Some(surname.as_str()));
                if !paired {
                    merged.insert(vec![surname.clone()], *count);
                }
            }
        }
    }
    merged
}

fn count(conn: &Connection, sql: &str) -> AppResult<u32> {
    Ok(conn.prepare_cached(sql)?.query_row([], |row| row.get(0))?)
}

/// Every clan with its people, and how many people have a clan.
fn clan_counts(
    conn: &Connection,
    briefs: &HashMap<i64, PersonBrief>,
) -> AppResult<(Vec<ClanCount>, u32)> {
    let holders = holders(conn)?;
    let mut counts = Vec::new();
    for clan in all_clans(conn)? {
        let mut count = ClanCount {
            id: clan.id,
            name: clan.data.name,
            color: clan.data.color,
            people: 0,
            men: 0,
            women: 0,
            living: 0,
        };
        for (person, held) in &holders {
            let Some(brief) = briefs.get(person) else {
                continue;
            };
            if held.iter().any(|held| held.clan_id == clan.id) {
                count.people += 1;
                count.men += u32::from(brief.sex == Sex::Male);
                count.women += u32::from(brief.sex == Sex::Female);
                count.living += u32::from(!brief.deceased);
            }
        }
        counts.push(count);
    }
    Ok((counts, u32::try_from(holders.len()).unwrap_or(u32::MAX)))
}

impl TreeFile {
    /// The statistics of the whole tree (spec 6.16).
    pub fn statistics(&self) -> AppResult<Statistics> {
        let conn = &self.conn;
        let briefs = all_briefs(conn)?;

        let mut by_sex = SexCounts::default();
        let mut deceased = 0;
        let mut male_names: HashMap<Vec<String>, u32> = HashMap::new();
        let mut female_names: HashMap<Vec<String>, u32> = HashMap::new();
        let mut surnames: HashMap<String, u32> = HashMap::new();
        // (person, birth day, age at death)
        let mut lives: Vec<(&PersonBrief, i64, i64)> = Vec::new();
        let mut decades: BTreeMap<i32, u32> = BTreeMap::new();

        for brief in briefs.values() {
            match brief.sex {
                Sex::Male => by_sex.male += 1,
                Sex::Female => by_sex.female += 1,
                Sex::Other => by_sex.other += 1,
                Sex::Unknown => by_sex.unknown += 1,
            }
            deceased += u32::from(brief.deceased);
            if let Some(given) = brief.name.given.split_whitespace().next() {
                let names = match brief.sex {
                    Sex::Male => Some(&mut male_names),
                    Sex::Female => Some(&mut female_names),
                    _ => None,
                };
                if let Some(names) = names {
                    *names.entry(vec![given.to_string()]).or_default() += 1;
                }
            }
            let surname = brief.name.surname.trim();
            if !surname.is_empty() {
                *surnames.entry(surname.to_string()).or_default() += 1;
            }
            let born = brief.birth.as_ref().and_then(|date| date.sort_day());
            if let Some(born) = born {
                let (year, _, _) = date_of_day(Calendar::Gregorian, born);
                *decades.entry(year.div_euclid(10) * 10).or_default() += 1;
                let died = brief.death.as_ref().and_then(|date| date.sort_day());
                if let Some(died) = died.filter(|&died| died >= born) {
                    lives.push((brief, born, whole_years(born, died)));
                }
            }
        }

        let ages = |sex: Option<Sex>| {
            average(
                lives
                    .iter()
                    .filter(move |(brief, _, _)| sex.is_none_or(|sex| brief.sex == sex))
                    .map(|&(_, _, years)| years),
            )
        };
        let mut centuries: BTreeMap<i32, Vec<i64>> = BTreeMap::new();
        for &(_, born, years) in &lives {
            let (year, _, _) = date_of_day(Calendar::Gregorian, born);
            centuries
                .entry(year.div_euclid(100) * 100)
                .or_default()
                .push(years);
        }
        let lifespan_by_century = centuries
            .into_iter()
            .filter_map(|(from, years)| {
                average(years.into_iter()).map(|average| CenturyAverage { from, average })
            })
            .collect();
        let mut oldest = lives.clone();
        oldest.sort_by_key(|&(brief, born, years)| (Reverse(years), born, brief.id));
        let oldest = oldest
            .into_iter()
            .take(OLDEST)
            .map(|(brief, _, years)| LongLife {
                person: brief.clone(),
                years,
            })
            .collect();
        let births_by_decade = match (decades.keys().next(), decades.keys().next_back()) {
            (Some(&first), Some(&last)) => (first..=last)
                .step_by(10)
                .map(|from| DecadeCount {
                    from,
                    count: decades.get(&from).copied().unwrap_or(0),
                })
                .collect(),
            _ => Vec::new(),
        };

        let couples = count(
            conn,
            "SELECT count(*) FROM family
             WHERE partner1_id IS NOT NULL OR partner2_id IS NOT NULL",
        )?;
        let children = count(
            conn,
            "SELECT count(*) FROM family_child c JOIN family f ON f.id = c.family_id
             WHERE f.partner1_id IS NOT NULL OR f.partner2_id IS NOT NULL",
        )?;
        let people = u32::try_from(briefs.len()).unwrap_or(u32::MAX);
        let (clans, with_clan) = clan_counts(conn, &briefs)?;
        Ok(Statistics {
            people,
            by_sex,
            living: people - deceased,
            deceased,
            couples,
            children_per_couple: (couples > 0)
                .then(|| one_decimal(f64::from(children) / f64::from(couples))),
            places: count(conn, "SELECT count(*) FROM place")?,
            sources: count(conn, "SELECT count(*) FROM source")?,
            media: count(conn, "SELECT count(*) FROM media")?,
            male_names: top(male_names),
            female_names: top(female_names),
            surnames: top(surname_counts(surnames)),
            lifespan: ages(None),
            male_lifespan: ages(Some(Sex::Male)),
            female_lifespan: ages(Some(Sex::Female)),
            lifespan_by_century,
            oldest,
            births_by_decade,
            clans,
            without_clan: people.saturating_sub(with_clan),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::clans::ClanData;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, year};
    use crate::tree::events::{EventData, EventKind};
    use crate::tree::families::{ChildRelation, NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};

    fn event(kind: EventKind, date: crate::tree::dates::DateValue) -> EventData {
        EventData {
            date: Some(date),
            ..EventData::new(kind)
        }
    }

    fn someone(
        given: &str,
        surname: &str,
        sex: Sex,
        life: Option<(i32, Option<i32>)>,
    ) -> PersonData {
        let mut data = person(given, surname);
        data.sex = sex;
        if let Some((born, died)) = life {
            data.events
                .push(event(EventKind::Birth, date(DateKind::Plain, year(born))));
            if let Some(died) = died {
                data.events
                    .push(event(EventKind::Death, date(DateKind::Plain, year(died))));
            }
        }
        data
    }

    fn names(list: &[NameCount]) -> Vec<(String, u32)> {
        list.iter()
            .map(|n| (n.forms.join(" / "), n.count))
            .collect()
    }

    #[test]
    fn male_forms_of_surnames() {
        assert_eq!(male_form("Петрова").as_deref(), Some("Петров"));
        assert_eq!(male_form("Ковачева").as_deref(), Some("Ковачев"));
        assert_eq!(male_form("Михайловска").as_deref(), Some("Михайловски"));
        assert_eq!(male_form("Petrova").as_deref(), Some("Petrov"));
        assert_eq!(male_form("Петров"), None);
        assert_eq!(male_form("ова"), None);
    }

    #[test]
    fn the_statistics_count_people_names_lifespans_and_births() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree
            .create_person(someone(
                "Иван",
                "Петров",
                Sex::Male,
                Some((1850, Some(1920))),
            ))
            .unwrap();
        for data in [
            someone("Мария", "Петрова", Sex::Female, Some((1855, Some(1945)))),
            someone("Иван Асен", "Петров", Sex::Male, Some((1880, Some(1940)))),
            someone("Елена", "Калина", Sex::Female, Some((1912, None))),
            someone("Георги", "Иванов", Sex::Male, Some((1915, Some(1914)))),
            someone("", "", Sex::Unknown, None),
        ] {
            tree.create_person(data).unwrap();
        }
        tree.add_relative(
            ivan,
            NewRelative {
                kind: RelativeKind::Child,
                person: RelativeRef::New(Box::new(someone(
                    "Стоян",
                    "Петров",
                    Sex::Male,
                    Some((1890, None)),
                ))),
                family_id: None,
                relation: ChildRelation::Biological,
            },
        )
        .unwrap();

        let stats = tree.statistics().unwrap();
        assert_eq!(stats.people, 7);
        assert_eq!(
            stats.by_sex,
            SexCounts {
                male: 4,
                female: 2,
                other: 0,
                unknown: 1
            }
        );
        // Born more than 110 years ago or with a death; the rest are living.
        assert_eq!((stats.living, stats.deceased), (1, 6));
        assert_eq!((stats.couples, stats.children_per_couple), (1, Some(1.0)));
        assert_eq!((stats.places, stats.sources, stats.media), (0, 0, 0));

        assert_eq!(
            names(&stats.male_names),
            vec![
                ("Иван".to_string(), 2),
                ("Георги".to_string(), 1),
                ("Стоян".to_string(), 1)
            ]
        );
        assert_eq!(
            names(&stats.female_names),
            vec![("Елена".to_string(), 1), ("Мария".to_string(), 1)]
        );
        // "Калина" has no male form in the tree: it stays as it is.
        assert_eq!(
            names(&stats.surnames),
            vec![
                ("Петров / Петрова".to_string(), 4),
                ("Иванов".to_string(), 1),
                ("Калина".to_string(), 1)
            ]
        );

        // 70, 90 and 60 years; a death before the birth is left out.
        assert_eq!(
            stats.lifespan,
            Some(Average {
                years: 73.3,
                people: 3
            })
        );
        assert_eq!(stats.male_lifespan.as_ref().map(|a| a.years), Some(65.0));
        assert_eq!(stats.female_lifespan.as_ref().map(|a| a.years), Some(90.0));
        assert_eq!(
            stats
                .lifespan_by_century
                .iter()
                .map(|c| (c.from, c.average.people))
                .collect::<Vec<_>>(),
            vec![(1800, 3)]
        );
        assert_eq!(
            stats
                .oldest
                .iter()
                .map(|l| (l.person.name.given.as_str(), l.years))
                .collect::<Vec<_>>(),
            vec![("Мария", 90), ("Иван", 70), ("Иван Асен", 60)]
        );
        assert_eq!(
            stats
                .births_by_decade
                .iter()
                .map(|d| (d.from, d.count))
                .collect::<Vec<_>>(),
            vec![
                (1850, 2),
                (1860, 0),
                (1870, 0),
                (1880, 1),
                (1890, 1),
                (1900, 0),
                (1910, 2)
            ]
        );
    }

    #[test]
    fn a_person_with_two_clans_counts_in_both() {
        let (_dir, mut tree) = new_tree();
        let peter = tree
            .create_person(someone("Петър", "Желев", Sex::Male, Some((1840, None))))
            .unwrap();
        let mut child = |given: &str, sex: Sex, born: i32| {
            tree.add_relative(
                peter,
                NewRelative {
                    kind: RelativeKind::Child,
                    person: RelativeRef::New(Box::new(someone(
                        given,
                        "Желев",
                        sex,
                        Some((born, None)),
                    ))),
                    family_id: None,
                    relation: ChildRelation::Biological,
                },
            )
            .unwrap()
        };
        child("Иван", Sex::Male, 1960);
        let ana = child("Ана", Sex::Female, 1965);
        tree.create_person(someone("Мария", "Колева", Sex::Female, None))
            .unwrap();
        let clan = |name: &str| ClanData {
            name: name.to_string(),
            color: "blue".to_string(),
            note: String::new(),
        };
        tree.create_clan(clan("Желеви"), Some(peter)).unwrap();
        tree.create_clan(clan("Колеви"), Some(ana)).unwrap();
        tree.create_clan(clan("Никои"), None).unwrap();

        let stats = tree.statistics().unwrap();
        let counts: Vec<_> = stats
            .clans
            .iter()
            .map(|c| (c.name.as_str(), [c.people, c.men, c.women, c.living]))
            .collect();
        assert_eq!(
            counts,
            vec![
                ("Желеви", [3, 2, 1, 2]),
                ("Колеви", [1, 0, 1, 1]),
                ("Никои", [0; 4]),
            ]
        );
        assert_eq!(stats.without_clan, 1);
    }

    #[test]
    fn an_empty_tree_has_no_averages() {
        let (_dir, tree) = new_tree();
        let stats = tree.statistics().unwrap();
        assert_eq!(stats.people, 0);
        assert_eq!(stats.children_per_couple, None);
        assert_eq!(stats.lifespan, None);
        assert!(stats.births_by_decade.is_empty() && stats.surnames.is_empty());
    }
}
