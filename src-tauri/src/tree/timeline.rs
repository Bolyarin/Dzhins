//! The timeline of a person or a couple (spec 6.14): their events in date order, with
//! the births and deaths of the close relatives around them.

use super::TreeFile;
use super::dates::{DateValue, date_from_column};
use super::events::{EventKind, sort_events};
use super::families::{
    PersonBrief, child_rows, couples_by_date, families_as_child, partners_of, person_brief,
};
use super::people::{person_exists, person_missing};
use super::places::place_title;
use crate::error::AppResult;
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashSet;

/// How the owner of an event is related to the person (or couple) of the timeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TimelineRelation {
    /// The person's own (on a couple's timeline: one of the partners').
    Own,
    /// A couple's event.
    Couple,
    Parent,
    Sibling,
    Partner,
    Child,
    Grandchild,
}

/// A person whose ages the timeline shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelinePerson {
    pub person: PersonBrief,
    /// The sort day (spec 5.4) of the first birth.
    pub born_on: Option<i64>,
    /// The sort day of the first death or burial.
    pub died_on: Option<i64>,
}

/// A couple of the person, to show the couple's timeline instead.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineCouple {
    pub id: i64,
    pub partner: Option<PersonBrief>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEvent {
    pub id: i64,
    pub kind: EventKind,
    pub custom_kind: String,
    pub date: Option<DateValue>,
    pub sort_day: Option<i64>,
    /// "HH:MM" of an exact date.
    pub time: Option<String>,
    /// When a birth was registered.
    pub registered: Option<DateValue>,
    /// A marriage that is both civil and church.
    pub both_rites: bool,
    /// The place's title ("" for none).
    pub place: String,
    pub description: String,
    pub relation: TimelineRelation,
    /// Whose event: the person or relative; for a couple's event the other partner on
    /// a person's timeline, and nobody on the couple's own.
    pub person: Option<PersonBrief>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    /// Whose ages are shown: the person, or the partners of the couple.
    pub subjects: Vec<TimelinePerson>,
    /// The person's couples (none on a couple's timeline).
    pub couples: Vec<TimelineCouple>,
    /// By date, the undated ones last.
    pub events: Vec<TimelineEvent>,
}

/// Whose events to read, and which.
enum Source {
    /// All the events of a person.
    Person(i64),
    /// Only the births and deaths of a relative.
    LifeOf(i64),
    Couple(i64),
}

fn read_events(
    conn: &Connection,
    source: Source,
    relation: TimelineRelation,
    person: Option<&PersonBrief>,
    out: &mut Vec<TimelineEvent>,
) -> AppResult<()> {
    let (filter, id) = match source {
        Source::Person(id) => ("person_id = ?1", id),
        Source::LifeOf(id) => ("person_id = ?1 AND kind IN ('birth', 'death')", id),
        Source::Couple(id) => ("family_id = ?1", id),
    };
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT id, kind, custom_kind, date, date_sort, place_id, description,
                time, registered, both_rites
         FROM event WHERE {filter}"
    ))?;
    let rows = stmt.query_map([id], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<i64>>(4)?,
            row.get::<_, Option<i64>>(5)?,
            row.get::<_, String>(6)?,
            row.get::<_, Option<String>>(7)?,
            row.get::<_, Option<String>>(8)?,
            row.get::<_, bool>(9)?,
        ))
    })?;
    for row in rows {
        let (id, kind, custom_kind, date, sort_day, place, description, time, registered, both) =
            row?;
        out.push(TimelineEvent {
            id,
            kind: EventKind::parse(&kind)?,
            custom_kind,
            date: date_from_column(date)?,
            sort_day,
            time,
            registered: date_from_column(registered)?,
            both_rites: both,
            place: place
                .map(|id| place_title(conn, id))
                .transpose()?
                .unwrap_or_default(),
            description,
            relation,
            person: person.cloned(),
        });
    }
    Ok(())
}

fn subject(conn: &Connection, person: PersonBrief) -> AppResult<TimelinePerson> {
    let day = |kinds: &str| -> AppResult<Option<i64>> {
        Ok(conn
            .prepare_cached(&format!(
                "SELECT min(date_sort) FROM event WHERE person_id = ?1 AND kind IN ({kinds})"
            ))?
            .query_row([person.id], |row| row.get(0))?)
    };
    Ok(TimelinePerson {
        born_on: day("'birth'")?,
        died_on: day("'death', 'burial'")?,
        person,
    })
}

/// In the order of the events of a person (`sort_events`).
fn sorted(mut events: Vec<TimelineEvent>) -> Vec<TimelineEvent> {
    sort_events(&mut events, |event| {
        (event.sort_day, event.kind, event.time.clone(), event.id)
    });
    events
}

impl TreeFile {
    /// The timeline of a person (spec 6.14): their events, their couples' events and
    /// the births and deaths of their parents, siblings, partners, children and
    /// grandchildren. Which of the relatives' events fall in the person's life is for
    /// the view to decide (it can show all of them).
    pub fn timeline(&self, person: i64) -> AppResult<Timeline> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        let conn = &self.conn;
        let me = person_brief(conn, person)?;
        let mut events = Vec::new();
        read_events(
            conn,
            Source::Person(person),
            TimelineRelation::Own,
            Some(&me),
            &mut events,
        )?;

        let mut relatives = Vec::new();
        for family in families_as_child(conn, person)? {
            for parent in partners_of(conn, family)?.into_iter().flatten() {
                relatives.push((parent, TimelineRelation::Parent));
            }
            for row in child_rows(conn, family)? {
                relatives.push((row.person, TimelineRelation::Sibling));
            }
        }
        let mut couples = Vec::new();
        for family in couples_by_date(conn, person)? {
            let partner = partners_of(conn, family)?
                .into_iter()
                .flatten()
                .find(|&id| id != person);
            let partner_brief = partner.map(|id| person_brief(conn, id)).transpose()?;
            read_events(
                conn,
                Source::Couple(family),
                TimelineRelation::Couple,
                partner_brief.as_ref(),
                &mut events,
            )?;
            if let Some(id) = partner {
                relatives.push((id, TimelineRelation::Partner));
            }
            couples.push(TimelineCouple {
                id: family,
                partner: partner_brief,
            });
            for row in child_rows(conn, family)? {
                relatives.push((row.person, TimelineRelation::Child));
                for grand_family in couples_by_date(conn, row.person)? {
                    for grand in child_rows(conn, grand_family)? {
                        relatives.push((grand.person, TimelineRelation::Grandchild));
                    }
                }
            }
        }
        // Everyone once, as the closest relation found first.
        let mut seen = HashSet::from([person]);
        for (id, relation) in relatives {
            if !seen.insert(id) {
                continue;
            }
            let brief = person_brief(conn, id)?;
            read_events(
                conn,
                Source::LifeOf(id),
                relation,
                Some(&brief),
                &mut events,
            )?;
        }

        Ok(Timeline {
            subjects: vec![subject(conn, me)?],
            couples,
            events: sorted(events),
        })
    }

    /// The timeline of a couple (spec 6.14): the events of both partners and of the
    /// couple, and the births and deaths of their children.
    pub fn family_timeline(&self, family: i64) -> AppResult<Timeline> {
        let conn = &self.conn;
        let partners = partners_of(conn, family)?;
        let mut subjects = Vec::new();
        let mut events = Vec::new();
        for id in partners.into_iter().flatten() {
            let brief = person_brief(conn, id)?;
            read_events(
                conn,
                Source::Person(id),
                TimelineRelation::Own,
                Some(&brief),
                &mut events,
            )?;
            subjects.push(subject(conn, brief)?);
        }
        read_events(
            conn,
            Source::Couple(family),
            TimelineRelation::Couple,
            None,
            &mut events,
        )?;
        let mut seen: HashSet<i64> = partners.into_iter().flatten().collect();
        for row in child_rows(conn, family)? {
            if !seen.insert(row.person) {
                continue;
            }
            let brief = person_brief(conn, row.person)?;
            read_events(
                conn,
                Source::LifeOf(row.person),
                TimelineRelation::Child,
                Some(&brief),
                &mut events,
            )?;
        }
        Ok(Timeline {
            subjects,
            couples: Vec::new(),
            events: sorted(events),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::events::EventData;
    use crate::tree::families::{ChildRelation, NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::people::{PersonData, Sex};

    fn event(kind: EventKind, in_year: i32) -> EventData {
        EventData {
            date: Some(date(DateKind::Plain, year(in_year))),
            ..EventData::new(kind)
        }
    }

    fn life(given: &str, sex: Sex, born: i32, died: Option<i32>) -> PersonData {
        let mut data = person(given, "");
        data.sex = sex;
        data.events = vec![event(EventKind::Birth, born)];
        if let Some(died) = died {
            data.events.push(event(EventKind::Death, died));
        }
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

    /// (who, kind, relation) of each event, in order.
    fn rows(timeline: &Timeline) -> Vec<(String, EventKind, TimelineRelation)> {
        timeline
            .events
            .iter()
            .map(|e| {
                let who = e
                    .person
                    .as_ref()
                    .map(|p| p.name.given.clone())
                    .unwrap_or_default();
                (who, e.kind, e.relation)
            })
            .collect()
    }

    #[test]
    fn a_persons_timeline_has_their_events_their_couples_and_their_relatives_lives() {
        use EventKind::*;
        use TimelineRelation as R;
        let (_dir, mut tree) = new_tree();
        let mut ivan_data = life("Иван", Sex::Male, 1890, Some(1960));
        ivan_data.events.push(event(Military, 1912));
        let ivan = tree.create_person(ivan_data).unwrap();
        add(
            &mut tree,
            ivan,
            RelativeKind::Father,
            life("Георги", Sex::Male, 1860, Some(1920)),
        );
        add(
            &mut tree,
            ivan,
            RelativeKind::Sibling,
            life("Мара", Sex::Female, 1893, None),
        );
        let elena = add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            life("Елена", Sex::Female, 1895, Some(1970)),
        );
        let couple = couples_by_date(&tree.conn, ivan).unwrap()[0];
        let mut family = tree.get_family(couple).unwrap().data;
        family.events.push(event(ChurchMarriage, 1919));
        tree.update_family(couple, family).unwrap();
        let anna = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            life("Анна", Sex::Female, 1920, None),
        );
        add(
            &mut tree,
            anna,
            RelativeKind::Child,
            life("Вела", Sex::Female, 1945, None),
        );
        // Not a close relative: the father of Elena.
        add(
            &mut tree,
            elena,
            RelativeKind::Father,
            life("Тъст", Sex::Male, 1865, Some(1930)),
        );

        let timeline = tree.timeline(ivan).unwrap();
        assert_eq!(timeline.subjects.len(), 1);
        assert!(timeline.subjects[0].born_on.is_some());
        assert!(timeline.subjects[0].died_on > timeline.subjects[0].born_on);
        assert_eq!(timeline.couples.len(), 1);
        assert_eq!(timeline.couples[0].partner.as_ref().unwrap().id, elena);
        let s = |name: &str| name.to_string();
        assert_eq!(
            rows(&timeline),
            vec![
                (s("Георги"), Birth, R::Parent),
                (s("Иван"), Birth, R::Own),
                (s("Мара"), Birth, R::Sibling),
                (s("Елена"), Birth, R::Partner),
                (s("Иван"), Military, R::Own),
                (s("Елена"), ChurchMarriage, R::Couple),
                (s("Анна"), Birth, R::Child),
                (s("Георги"), Death, R::Parent),
                (s("Вела"), Birth, R::Grandchild),
                (s("Иван"), Death, R::Own),
                (s("Елена"), Death, R::Partner),
            ]
        );

        let couple_line = tree.family_timeline(couple).unwrap();
        assert_eq!(couple_line.subjects.len(), 2);
        assert!(couple_line.couples.is_empty());
        assert_eq!(
            rows(&couple_line),
            vec![
                (s("Иван"), Birth, R::Own),
                (s("Елена"), Birth, R::Own),
                (s("Иван"), Military, R::Own),
                (s(""), ChurchMarriage, R::Couple),
                (s("Анна"), Birth, R::Child),
                (s("Иван"), Death, R::Own),
                (s("Елена"), Death, R::Own),
            ]
        );

        assert_eq!(
            tree.timeline(9999).unwrap_err().code,
            crate::error::ErrorCode::RecordNotFound
        );
        assert!(tree.family_timeline(9999).is_err());
    }

    #[test]
    fn events_of_a_day_go_by_time_and_a_marriage_with_both_rites_is_one() {
        use EventKind::*;
        let (_dir, mut tree) = new_tree();
        let ivan = tree
            .create_person(life("Иван", Sex::Male, 1890, None))
            .unwrap();
        let on_day = |kind, time: Option<&str>| EventData {
            date: Some(date(DateKind::Plain, on(1920, 3, 5))),
            time: time.map(String::from),
            ..EventData::new(kind)
        };
        add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            life("Елена", Sex::Female, 1895, None),
        );
        for (given, time) in [("Втори", Some("14:45")), ("Първи", Some("09:30"))] {
            let mut twin = person(given, "");
            twin.events = vec![EventData {
                registered: Some(date(DateKind::Plain, year(1921))),
                ..on_day(Birth, time)
            }];
            add(&mut tree, ivan, RelativeKind::Child, twin);
        }
        let couple = couples_by_date(&tree.conn, ivan).unwrap()[0];
        let mut family = tree.get_family(couple).unwrap().data;
        family.events = vec![EventData {
            both_rites: true,
            ..on_day(CivilMarriage, Some("08:00"))
        }];
        tree.update_family(couple, family).unwrap();

        let timeline = tree.timeline(ivan).unwrap();
        let day: Vec<_> = timeline.events[2..]
            .iter()
            .map(|e| (e.kind, e.time.as_deref().unwrap(), e.both_rites))
            .collect();
        assert_eq!(
            day,
            vec![
                (CivilMarriage, "08:00", true),
                (Birth, "09:30", false),
                (Birth, "14:45", false),
            ]
        );
        assert_eq!(
            timeline.events[3].registered,
            Some(date(DateKind::Plain, year(1921)))
        );
    }
}
