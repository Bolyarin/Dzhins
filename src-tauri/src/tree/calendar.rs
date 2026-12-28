//! The calendar (spec 6.15): births, deaths and marriages with a known day and month,
//! on their new-style day, for the months the view shows.

use super::TreeFile;
use super::dates::{Calendar, DateKind, DateValue, date_from_column, date_of_day, day_number};
use super::events::EventKind;
use super::families::{PersonBrief, partners_of, person_brief};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// A birth, death or marriage that comes back every year.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEntry {
    /// The event.
    pub id: i64,
    /// Birth, death, civil or church marriage.
    pub kind: EventKind,
    /// A marriage that is both civil and church: one entry.
    pub both_rites: bool,
    /// The date as entered (an old-style date stays old style).
    pub date: DateValue,
    /// The new-style date of the event.
    pub year: i32,
    pub month: u8,
    pub day: u8,
    /// The person, or the partners of the couple.
    pub people: Vec<PersonBrief>,
    /// The couple of a marriage.
    pub family: Option<i64>,
    /// The birth of a living person, or the marriage of two living partners who have
    /// not separated or divorced.
    pub living: bool,
}

/// The new-style year, month and day of an exact date ("5 March 1890"); none for a
/// partial, inexact or free-text date.
fn new_style_day(date: &DateValue) -> Option<(i32, u8, u8)> {
    if date.kind != DateKind::Plain {
        return None;
    }
    let part = date.start?;
    let (month, day) = (part.month?, part.day?);
    Some(match date.calendar {
        Calendar::Gregorian => (part.year, month, day),
        Calendar::Julian => date_of_day(
            Calendar::Gregorian,
            day_number(Calendar::Julian, part.year, month, day),
        ),
    })
}

/// A couple that has a separation or a divorce.
fn has_ended(conn: &Connection, family: i64) -> AppResult<bool> {
    Ok(conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM event
             WHERE family_id = ?1 AND kind IN ('separation', 'divorce'))",
        )?
        .query_row([family], |row| row.get(0))?)
}

/// The brief of a person, read once however many entries they are in.
fn brief_of(
    conn: &Connection,
    briefs: &mut HashMap<i64, PersonBrief>,
    id: i64,
) -> AppResult<PersonBrief> {
    if let Some(brief) = briefs.get(&id) {
        return Ok(brief.clone());
    }
    let brief = person_brief(conn, id)?;
    briefs.insert(id, brief.clone());
    Ok(brief)
}

impl TreeFile {
    /// The births, deaths and marriages whose new-style month is one of `months`
    /// (spec 6.15): of a person the first birth and the first death with an exact
    /// date, of a couple every marriage. By month and day; on one day births first.
    pub fn calendar(&self, months: &[u8]) -> AppResult<Vec<CalendarEntry>> {
        if let Some(month) = months.iter().find(|month| !(1..=12).contains(*month)) {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                format!("there is no month {month}"),
            ));
        }
        let conn = &self.conn;
        let mut stmt = conn.prepare_cached(
            "SELECT id, kind, date, person_id, family_id, both_rites FROM event
             WHERE kind IN ('birth', 'death', 'civil_marriage', 'church_marriage')
               AND date IS NOT NULL
             ORDER BY date_sort, time IS NULL, time, id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, bool>(5)?,
            ))
        })?;

        // Who already has their first exact birth (or death).
        let mut taken = HashSet::new();
        let mut briefs = HashMap::new();
        let mut entries = Vec::new();
        for row in rows {
            let (id, kind, date, person, family, both_rites) = row?;
            let kind = EventKind::parse(&kind)?;
            let Some(date) = date_from_column(date)? else {
                continue;
            };
            let Some((year, month, day)) = new_style_day(&date) else {
                continue;
            };
            if let Some(person) = person
                && !taken.insert((person, kind as u8))
            {
                continue;
            }
            if !months.contains(&month) {
                continue;
            }
            let (people, living) = match (person, family) {
                (Some(person), _) => {
                    let brief = brief_of(conn, &mut briefs, person)?;
                    let living = kind == EventKind::Birth && !brief.deceased;
                    (vec![brief], living)
                }
                (None, Some(family)) => {
                    let partners = partners_of(conn, family)?;
                    let mut people = Vec::new();
                    for id in partners.into_iter().flatten() {
                        people.push(brief_of(conn, &mut briefs, id)?);
                    }
                    if people.is_empty() {
                        continue;
                    }
                    let living = people.len() == 2
                        && people.iter().all(|person| !person.deceased)
                        && !has_ended(conn, family)?;
                    (people, living)
                }
                (None, None) => continue,
            };
            entries.push(CalendarEntry {
                id,
                kind,
                both_rites,
                date,
                year,
                month,
                day,
                people,
                family,
                living,
            });
        }
        entries.sort_by_key(|entry| {
            (
                entry.month,
                entry.day,
                entry.kind as u8,
                entry.year,
                entry.id,
            )
        });
        Ok(entries)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::events::EventData;
    use crate::tree::families::{
        ChildRelation, NewRelative, RelativeKind, RelativeRef, couples_by_date,
    };
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::people::{LivingStatus, PersonData};

    fn event(kind: EventKind, date: DateValue) -> EventData {
        EventData {
            date: Some(date),
            ..EventData::new(kind)
        }
    }

    fn exact(y: i32, m: u8, d: u8) -> DateValue {
        date(DateKind::Plain, on(y, m, d))
    }

    fn born(given: &str, events: Vec<EventData>) -> PersonData {
        let mut data = person(given, "Петров");
        data.events = events;
        data
    }

    fn partner(tree: &mut TreeFile, to: i64, data: PersonData) -> (i64, i64) {
        let id = tree
            .add_relative(
                to,
                NewRelative {
                    kind: RelativeKind::Partner,
                    person: RelativeRef::New(Box::new(data)),
                    family_id: None,
                    relation: ChildRelation::Biological,
                },
            )
            .unwrap();
        let family = couples_by_date(&tree.conn, to).unwrap()[0];
        (id, family)
    }

    fn marry(tree: &mut TreeFile, family: i64, events: Vec<EventData>) {
        let mut data = tree.get_family(family).unwrap().data;
        data.events = events;
        tree.update_family(family, data).unwrap();
    }

    /// (given names, kind, month, day, living) of each entry.
    fn rows(entries: &[CalendarEntry]) -> Vec<(String, EventKind, u8, u8, bool)> {
        entries
            .iter()
            .map(|entry| {
                let names: Vec<_> = entry.people.iter().map(|p| p.name.given.as_str()).collect();
                (
                    names.join(" и "),
                    entry.kind,
                    entry.month,
                    entry.day,
                    entry.living,
                )
            })
            .collect()
    }

    #[test]
    fn the_calendar_has_exact_births_deaths_and_marriages_on_their_new_style_day() {
        use EventKind::*;
        let (_dir, mut tree) = new_tree();
        let ivan = tree
            .create_person(born(
                "Иван",
                vec![
                    event(Birth, exact(1990, 3, 5)),
                    // A second, later birth (another source): not in the calendar.
                    event(Birth, exact(1991, 3, 20)),
                ],
            ))
            .unwrap();
        let (_elena, couple) = partner(
            &mut tree,
            ivan,
            born("Елена", vec![event(Birth, exact(1992, 4, 30))]),
        );
        marry(
            &mut tree,
            couple,
            vec![
                event(CivilMarriage, exact(2015, 3, 14)),
                event(ChurchMarriage, exact(2015, 3, 21)),
            ],
        );
        // Old style: 21 February 1890 is 5 March by the new style.
        let mut old_style = exact(1890, 2, 21);
        old_style.calendar = Calendar::Julian;
        tree.create_person(born(
            "Георги",
            vec![event(Birth, old_style), event(Death, exact(1960, 3, 5))],
        ))
        .unwrap();
        // Not exact: none of these is in the calendar.
        tree.create_person(born(
            "Мара",
            vec![
                event(Birth, date(DateKind::About, on(1900, 3, 1))),
                event(Death, date(DateKind::Plain, year(1970))),
            ],
        ))
        .unwrap();
        // Living by the date, but marked deceased by hand.
        let mut stoyan = born("Стоян", vec![event(Birth, exact(1980, 3, 9))]);
        stoyan.living = LivingStatus::Deceased;
        tree.create_person(stoyan).unwrap();

        let march = tree.calendar(&[3]).unwrap();
        let s = |name: &str| name.to_string();
        assert_eq!(
            rows(&march),
            vec![
                (s("Георги"), Birth, 3, 5, false),
                (s("Иван"), Birth, 3, 5, true),
                (s("Георги"), Death, 3, 5, false),
                (s("Стоян"), Birth, 3, 9, false),
                (s("Иван и Елена"), CivilMarriage, 3, 14, true),
                (s("Иван и Елена"), ChurchMarriage, 3, 21, true),
            ]
        );
        let georgi = &march[0];
        assert_eq!(
            (georgi.year, georgi.date.calendar),
            (1890, Calendar::Julian)
        );
        assert_eq!(march[4].family, Some(couple));

        // A divorce: the marriages no longer count as living.
        let mut events = tree.get_family(couple).unwrap().data.events;
        events.push(event(Divorce, exact(2020, 1, 1)));
        marry(&mut tree, couple, events);
        let spring = tree.calendar(&[3, 4]).unwrap();
        assert!(
            spring
                .iter()
                .filter(|entry| entry.family.is_some())
                .all(|entry| !entry.living)
        );
        assert_eq!(spring.last().unwrap().people[0].name.given, "Елена");

        assert!(tree.calendar(&[1, 2]).unwrap().is_empty());
        assert_eq!(
            tree.calendar(&[13]).unwrap_err().code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn a_marriage_with_both_rites_is_one_entry_and_a_birthday_is_the_day_of_birth() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree
            .create_person(born(
                "Иван",
                vec![EventData {
                    registered: Some(exact(1990, 3, 12)),
                    ..event(EventKind::Birth, exact(1990, 3, 5))
                }],
            ))
            .unwrap();
        let (_, couple) = partner(&mut tree, ivan, born("Елена", Vec::new()));
        let both = EventData {
            both_rites: true,
            ..event(EventKind::ChurchMarriage, exact(2015, 3, 14))
        };
        marry(&mut tree, couple, vec![both]);
        let days: Vec<_> = tree
            .calendar(&[3])
            .unwrap()
            .iter()
            .map(|entry| (entry.kind, entry.day, entry.both_rites))
            .collect();
        assert_eq!(
            days,
            vec![
                (EventKind::Birth, 5, false),
                (EventKind::ChurchMarriage, 14, true)
            ]
        );
    }
}
