//! The data checks (spec 7.1): dates and ages that cannot be right. Only certain
//! mistakes are found: an inexact date counts with everything it can mean.

use super::TreeFile;
use super::charts::BRIEFS_ONE_BY_ONE;
use super::dates::{DateValue, date_from_column, today, whole_years};
use super::events::EventKind;
use super::families::{ChildRelation, PersonBrief, person_brief};
use super::history::{Action, ChangeLabel, Edit};
use super::people::{LivingStatus, Sex, all_briefs, main_name, person_missing};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// A child born more than this many days after the father's death is a mistake
/// (about ten months).
const POSTHUMOUS_DAYS: i64 = 305;

/// The longest key of a dismissed finding.
const MAX_KEY_CHARS: usize = 200;

text_enum!(
    /// What is wrong. The order is the order of the list.
    IssueKind {
        DeathBeforeBirth = "deathBeforeBirth",
        EventBeforeBirth = "eventBeforeBirth",
        RegisteredBeforeBirth = "registeredBeforeBirth",
        EventAfterDeath = "eventAfterDeath",
        TooOld = "tooOld",
        LivingTooOld = "livingTooOld",
        ParentBornAfterChild = "parentBornAfterChild",
        ParentTooYoung = "parentTooYoung",
        MotherTooOld = "motherTooOld",
        FatherTooOld = "fatherTooOld",
        BornAfterMotherDeath = "bornAfterMotherDeath",
        BornAfterFatherDeath = "bornAfterFatherDeath",
        CoupleEventBeforeBirth = "coupleEventBeforeBirth",
        CoupleEventAfterDeath = "coupleEventAfterDeath",
        MarriedTooYoung = "marriedTooYoung",
        FutureEvent = "futureEvent",
        OwnAncestor = "ownAncestor",
    }
);

/// The thresholds of the checks, in years (spec 7.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckSettings {
    pub max_age: i64,
    pub min_parent_age: i64,
    pub max_mother_age: i64,
    pub max_father_age: i64,
    pub min_marriage_age: i64,
}

impl Default for CheckSettings {
    fn default() -> Self {
        Self {
            max_age: 120,
            min_parent_age: 13,
            max_mother_age: 55,
            max_father_age: 80,
            min_marriage_age: 14,
        }
    }
}

impl CheckSettings {
    fn checked(self) -> AppResult<Self> {
        let all = [
            self.max_age,
            self.min_parent_age,
            self.max_mother_age,
            self.max_father_age,
            self.min_marriage_age,
        ];
        if all.iter().any(|years| !(0..=200).contains(years)) {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "a threshold is out of range",
            ));
        }
        Ok(self)
    }
}

/// The event a finding is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueEvent {
    pub id: i64,
    pub kind: EventKind,
    pub custom_kind: String,
    pub both_rites: bool,
    pub date: DateValue,
}

/// A finding of the checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    /// The kind with the people and the event: what "not an error" remembers.
    pub key: String,
    pub kind: IssueKind,
    pub person: PersonBrief,
    /// The child, the parent or the partner it is about.
    pub other: Option<PersonBrief>,
    /// The event that is wrong (for the ages: the one the age is at).
    pub event: Option<IssueEvent>,
    /// The date the event is compared with: a birth, a death or a registration.
    pub compared: Option<DateValue>,
    /// An age, in whole years.
    pub years: Option<i64>,
    pub dismissed: bool,
}

/// A dated event as the checks see it.
struct Dated {
    id: i64,
    kind: EventKind,
    custom_kind: String,
    both_rites: bool,
    /// When a birth was registered.
    registered: Option<DateValue>,
    date: DateValue,
    /// The sort day: the age shown is counted from it.
    day: i64,
    first: Option<i64>,
    last: Option<i64>,
}

impl Dated {
    /// The registration of the birth, if certainly before it.
    fn registered_before(&self) -> Option<&DateValue> {
        let registered = self.registered.as_ref()?;
        matches!((registered.bounds().1, self.first), (Some(a), Some(b)) if a < b)
            .then_some(registered)
    }

    /// Certainly before the other.
    fn before(&self, other: &Dated) -> bool {
        matches!((self.last, other.first), (Some(a), Some(b)) if a < b)
    }

    fn event(&self) -> IssueEvent {
        IssueEvent {
            id: self.id,
            kind: self.kind,
            custom_kind: self.custom_kind.clone(),
            both_rites: self.both_rites,
            date: self.date.clone(),
        }
    }
}

/// The youngest someone born on `birth` can be on `at`.
fn least_age(birth: &Dated, at: &Dated) -> Option<i64> {
    Some(whole_years(birth.last?, at.first?))
}

/// The oldest someone born on `birth` can be on `at`.
fn greatest_age(birth: &Dated, at: &Dated) -> Option<i64> {
    Some(whole_years(birth.first?, at.last?))
}

#[derive(Default)]
struct PersonDates {
    sex: Option<Sex>,
    living: Option<LivingStatus>,
    /// Indices into the events.
    events: Vec<usize>,
    birth: Option<usize>,
    death: Option<usize>,
}

/// A finding before its people are described.
struct Found {
    kind: IssueKind,
    person: i64,
    other: Option<i64>,
    event: Option<IssueEvent>,
    compared: Option<DateValue>,
    years: Option<i64>,
}

impl Found {
    fn new(kind: IssueKind, person: i64) -> Self {
        Self {
            kind,
            person,
            other: None,
            event: None,
            compared: None,
            years: None,
        }
    }

    fn other(self, other: Option<i64>) -> Self {
        Self { other, ..self }
    }

    fn event(self, event: &Dated) -> Self {
        Self {
            event: Some(event.event()),
            ..self
        }
    }

    fn compared(self, date: &Dated) -> Self {
        Self {
            compared: Some(date.date.clone()),
            ..self
        }
    }

    fn years(self, years: i64) -> Self {
        Self {
            years: Some(years),
            ..self
        }
    }

    fn key(&self) -> String {
        let id = |id: Option<i64>| id.map_or(String::new(), |id| id.to_string());
        format!(
            "{}:{}:{}:{}",
            self.kind.as_str(),
            self.person,
            id(self.other),
            id(self.event.as_ref().map(|event| event.id))
        )
    }
}

/// What the checks read from the tree, all at once.
struct Data {
    events: Vec<Dated>,
    people: HashMap<i64, PersonDates>,
    /// Dated events of each couple.
    family_events: HashMap<i64, Vec<usize>>,
    /// Each couple's partners.
    families: Vec<(i64, [Option<i64>; 2])>,
    /// (family, child, relation to partner 1, relation to partner 2).
    children: Vec<(i64, i64, ChildRelation, ChildRelation)>,
}

impl Data {
    fn read(conn: &Connection) -> AppResult<Self> {
        let mut people: HashMap<i64, PersonDates> = HashMap::new();
        let mut stmt = conn.prepare("SELECT id, sex, living FROM person")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            let (id, sex, living) = row?;
            people.insert(
                id,
                PersonDates {
                    sex: Some(Sex::parse(&sex)?),
                    living: Some(LivingStatus::parse(&living)?),
                    ..PersonDates::default()
                },
            );
        }

        let mut events = Vec::new();
        let mut family_events: HashMap<i64, Vec<usize>> = HashMap::new();
        let mut stmt = conn.prepare(
            "SELECT id, person_id, family_id, kind, custom_kind, date, date_sort, both_rites,
                    registered
             FROM event
             WHERE date_sort IS NOT NULL ORDER BY date_sort, time IS NULL, time, id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, Option<i64>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, bool>(7)?,
                row.get::<_, Option<String>>(8)?,
            ))
        })?;
        for row in rows {
            let (id, person, family, kind, custom_kind, date, day, both_rites, registered) = row?;
            let Some(date) = date_from_column(date)? else {
                continue;
            };
            let (first, last) = date.bounds();
            let index = events.len();
            let kind = EventKind::parse(&kind)?;
            events.push(Dated {
                id,
                kind,
                custom_kind,
                both_rites,
                registered: date_from_column(registered)?,
                date,
                day,
                first,
                last,
            });
            if let Some(person) = person.and_then(|person| people.get_mut(&person)) {
                person.events.push(index);
                // The events come by date: the first birth and death are the ones.
                if kind == EventKind::Birth && person.birth.is_none() {
                    person.birth = Some(index);
                }
                if kind == EventKind::Death && person.death.is_none() {
                    person.death = Some(index);
                }
            } else if let Some(family) = family {
                family_events.entry(family).or_default().push(index);
            }
        }

        let mut stmt =
            conn.prepare("SELECT id, partner1_id, partner2_id FROM family ORDER BY id")?;
        let families = stmt
            .query_map([], |row| Ok((row.get(0)?, [row.get(1)?, row.get(2)?])))?
            .collect::<Result<_, _>>()?;
        let mut stmt = conn.prepare(
            "SELECT family_id, person_id, relation1, relation2 FROM family_child ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?;
        let mut children = Vec::new();
        for row in rows {
            let (family, child, relation1, relation2) = row?;
            children.push((
                family,
                child,
                ChildRelation::parse(&relation1)?,
                ChildRelation::parse(&relation2)?,
            ));
        }
        Ok(Self {
            events,
            people,
            family_events,
            families,
            children,
        })
    }

    fn birth(&self, person: i64) -> Option<&Dated> {
        let index = self.people.get(&person)?.birth?;
        self.events.get(index)
    }

    fn death(&self, person: i64) -> Option<&Dated> {
        let index = self.people.get(&person)?.death?;
        self.events.get(index)
    }

    fn sex(&self, person: i64) -> Sex {
        self.people
            .get(&person)
            .and_then(|person| person.sex)
            .unwrap_or(Sex::Unknown)
    }
}

/// A person's own dates: death before birth, events outside the life, the age.
fn check_person(
    data: &Data,
    id: i64,
    person: &PersonDates,
    settings: CheckSettings,
    today: i64,
    found: &mut Vec<Found>,
) {
    let birth = data.birth(id);
    let death = data.death(id);
    if let (Some(birth), Some(death)) = (birth, death) {
        if death.before(birth) {
            found.push(
                Found::new(IssueKind::DeathBeforeBirth, id)
                    .event(death)
                    .compared(birth),
            );
        } else if least_age(birth, death).is_some_and(|age| age > settings.max_age) {
            found.push(
                Found::new(IssueKind::TooOld, id)
                    .event(death)
                    .compared(birth)
                    .years(whole_years(birth.day, death.day)),
            );
        }
    }
    for event in person
        .events
        .iter()
        .filter_map(|&index| data.events.get(index))
    {
        match event.kind {
            EventKind::Birth => {
                if let Some(registered) = event.registered_before() {
                    found.push(Found {
                        compared: Some(registered.clone()),
                        ..Found::new(IssueKind::RegisteredBeforeBirth, id).event(event)
                    });
                }
            }
            EventKind::Death => {}
            _ => {
                if let Some(birth) = birth.filter(|birth| event.before(birth)) {
                    found.push(
                        Found::new(IssueKind::EventBeforeBirth, id)
                            .event(event)
                            .compared(birth),
                    );
                }
            }
        }
        let after_death = !matches!(
            event.kind,
            EventKind::Birth | EventKind::Death | EventKind::Burial | EventKind::Other
        );
        if after_death && let Some(death) = death.filter(|death| death.before(event)) {
            found.push(
                Found::new(IssueKind::EventAfterDeath, id)
                    .event(event)
                    .compared(death),
            );
        }
        if event.first.is_some_and(|first| first > today) {
            found.push(Found::new(IssueKind::FutureEvent, id).event(event));
        }
    }
    let marked_living = person.living == Some(LivingStatus::Living);
    if marked_living
        && death.is_none()
        && let Some(birth) = birth
        && birth
            .last
            .is_some_and(|last| whole_years(last, today) > settings.max_age)
    {
        found.push(
            Found::new(IssueKind::LivingTooOld, id)
                .compared(birth)
                .years(whole_years(birth.day, today)),
        );
    }
}

/// A parent and a (biological) child: who was born when, and the parent's age.
fn check_parent(
    data: &Data,
    parent: i64,
    child: i64,
    settings: CheckSettings,
    found: &mut Vec<Found>,
) {
    let sex = data.sex(parent);
    let child_birth = data.birth(child);
    if let (Some(parent_birth), Some(child_birth)) = (data.birth(parent), child_birth) {
        let found_one = |kind| {
            Found::new(kind, parent)
                .other(Some(child))
                .event(child_birth)
                .years(whole_years(parent_birth.day, child_birth.day))
        };
        if child_birth.before(parent_birth) {
            found.push(
                Found::new(IssueKind::ParentBornAfterChild, parent)
                    .other(Some(child))
                    .event(parent_birth)
                    .compared(child_birth),
            );
        } else if greatest_age(parent_birth, child_birth)
            .is_some_and(|age| age < settings.min_parent_age)
        {
            found.push(found_one(IssueKind::ParentTooYoung));
        } else {
            let least = least_age(parent_birth, child_birth);
            match sex {
                Sex::Female if least.is_some_and(|age| age > settings.max_mother_age) => {
                    found.push(found_one(IssueKind::MotherTooOld));
                }
                Sex::Male if least.is_some_and(|age| age > settings.max_father_age) => {
                    found.push(found_one(IssueKind::FatherTooOld));
                }
                _ => {}
            }
        }
    }
    if let (Some(death), Some(child_birth)) = (data.death(parent), child_birth) {
        let kind = match sex {
            Sex::Female if death.before(child_birth) => Some(IssueKind::BornAfterMotherDeath),
            Sex::Male
                if matches!((death.last, child_birth.first),
                    (Some(died), Some(born)) if died + POSTHUMOUS_DAYS < born) =>
            {
                Some(IssueKind::BornAfterFatherDeath)
            }
            _ => None,
        };
        if let Some(kind) = kind {
            found.push(
                Found::new(kind, child)
                    .other(Some(parent))
                    .event(child_birth)
                    .compared(death),
            );
        }
    }
}

/// A couple's events against the lives of the partners.
fn check_couple(
    data: &Data,
    family: i64,
    partners: [Option<i64>; 2],
    settings: CheckSettings,
    today: i64,
    found: &mut Vec<Found>,
) {
    let events = data
        .family_events
        .get(&family)
        .map_or(&[][..], Vec::as_slice);
    for event in events.iter().filter_map(|&index| data.events.get(index)) {
        for (position, partner) in partners.into_iter().enumerate() {
            let Some(partner) = partner else {
                continue;
            };
            let other = partners[1 - position];
            let birth = data.birth(partner);
            if let Some(birth) = birth.filter(|birth| event.before(birth)) {
                found.push(
                    Found::new(IssueKind::CoupleEventBeforeBirth, partner)
                        .other(other)
                        .event(event)
                        .compared(birth),
                );
            } else if matches!(
                event.kind,
                EventKind::CivilMarriage | EventKind::ChurchMarriage
            ) && let Some(birth) = birth
                && greatest_age(birth, event).is_some_and(|age| age < settings.min_marriage_age)
            {
                found.push(
                    Found::new(IssueKind::MarriedTooYoung, partner)
                        .other(other)
                        .event(event)
                        .years(whole_years(birth.day, event.day)),
                );
            }
            if let Some(death) = data.death(partner).filter(|death| death.before(event)) {
                found.push(
                    Found::new(IssueKind::CoupleEventAfterDeath, partner)
                        .other(other)
                        .event(event)
                        .compared(death),
                );
            }
        }
        if event.first.is_some_and(|first| first > today)
            && let Some(partner) = partners[0].or(partners[1])
        {
            let other = if partners[0].is_some() {
                partners[1]
            } else {
                None
            };
            found.push(
                Found::new(IssueKind::FutureEvent, partner)
                    .other(other)
                    .event(event),
            );
        }
    }
}

/// The people who are their own ancestors: those in a loop of parents (Tarjan's
/// strongly connected components, without recursion).
fn people_in_loops(parents: &HashMap<i64, Vec<i64>>) -> Vec<i64> {
    struct State {
        index: HashMap<i64, usize>,
        low: HashMap<i64, usize>,
        on_stack: HashSet<i64>,
        stack: Vec<i64>,
    }
    impl State {
        fn visit(&mut self, node: i64) {
            let number = self.index.len();
            self.index.insert(node, number);
            self.low.insert(node, number);
            self.stack.push(node);
            self.on_stack.insert(node);
        }

        fn lower(&mut self, node: i64, to: usize) {
            if let Some(low) = self.low.get_mut(&node) {
                *low = (*low).min(to);
            }
        }
    }

    let edges = |node: i64| parents.get(&node).map_or(&[][..], Vec::as_slice);
    let mut state = State {
        index: HashMap::new(),
        low: HashMap::new(),
        on_stack: HashSet::new(),
        stack: Vec::new(),
    };
    let mut found = Vec::new();
    let mut starts: Vec<i64> = parents.keys().copied().collect();
    starts.sort_unstable();
    for start in starts {
        if state.index.contains_key(&start) {
            continue;
        }
        state.visit(start);
        // Each node being visited, with the next of its edges to follow.
        let mut work: Vec<(i64, usize)> = vec![(start, 0)];
        while let Some(&(node, next)) = work.last() {
            if let Some(&parent) = edges(node).get(next) {
                if let Some(top) = work.last_mut() {
                    top.1 += 1;
                }
                match state.index.get(&parent).copied() {
                    None => {
                        state.visit(parent);
                        work.push((parent, 0));
                    }
                    Some(number) if state.on_stack.contains(&parent) => state.lower(node, number),
                    Some(_) => {}
                }
                continue;
            }
            work.pop();
            let low = state.low.get(&node).copied().unwrap_or_default();
            if let Some(&(caller, _)) = work.last() {
                state.lower(caller, low);
            }
            if Some(&low) == state.index.get(&node) {
                let mut component = Vec::new();
                while let Some(member) = state.stack.pop() {
                    state.on_stack.remove(&member);
                    component.push(member);
                    if member == node {
                        break;
                    }
                }
                if component.len() > 1 || edges(node).contains(&node) {
                    found.extend(component);
                }
            }
        }
    }
    found.sort_unstable();
    found
}

/// The person in a dismissed finding's key ("kind:person:other:event").
fn key_person(key: &str) -> AppResult<i64> {
    let invalid = || AppError::new(ErrorCode::InvalidInput, format!("bad finding key {key:?}"));
    if key.chars().count() > MAX_KEY_CHARS {
        return Err(invalid());
    }
    let mut parts = key.split(':');
    let kind = parts.next().unwrap_or_default();
    IssueKind::parse(kind).map_err(|_| invalid())?;
    parts
        .next()
        .and_then(|person| person.parse().ok())
        .ok_or_else(invalid)
}

/// Forgets the dismissed findings about a person (when the person is deleted), so a
/// new person with the same id does not inherit them.
pub(super) fn forget_dismissed(edit: &mut Edit<'_>, person: i64) -> AppResult<()> {
    let ids: Vec<i64> = edit
        .conn()
        .prepare_cached(
            "SELECT id FROM dismissed_issue WHERE key LIKE '%:' || ?1 || ':%' ORDER BY id",
        )?
        .query_map([person], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids {
        edit.delete("dismissed_issue", id)?;
    }
    Ok(())
}

impl TreeFile {
    /// Checks the whole tree (spec 7.1). The findings come by kind, then by person.
    pub fn check_tree(&self, settings: CheckSettings) -> AppResult<Vec<Issue>> {
        let settings = settings.checked()?;
        let conn = &self.conn;
        let data = Data::read(conn)?;
        let today = today();
        let mut found = Vec::new();

        let mut ids: Vec<i64> = data.people.keys().copied().collect();
        ids.sort_unstable();
        for &id in &ids {
            if let Some(person) = data.people.get(&id) {
                check_person(&data, id, person, settings, today, &mut found);
            }
        }
        let partners: HashMap<i64, [Option<i64>; 2]> = data.families.iter().copied().collect();
        let mut parents: HashMap<i64, Vec<i64>> = HashMap::new();
        for &(family, child, relation1, relation2) in &data.children {
            let Some(pair) = partners.get(&family) else {
                continue;
            };
            for (parent, relation) in [(pair[0], relation1), (pair[1], relation2)] {
                let Some(parent) = parent else {
                    continue;
                };
                parents.entry(child).or_default().push(parent);
                if matches!(relation, ChildRelation::Biological | ChildRelation::Unknown) {
                    check_parent(&data, parent, child, settings, &mut found);
                }
            }
        }
        for &(family, pair) in &data.families {
            check_couple(&data, family, pair, settings, today, &mut found);
        }
        for person in people_in_loops(&parents) {
            found.push(Found::new(IssueKind::OwnAncestor, person));
        }

        let order = |kind: IssueKind| kind as usize;
        found.sort_by_key(|issue| (order(issue.kind), issue.person));
        let dismissed: HashSet<String> = conn
            .prepare("SELECT key FROM dismissed_issue")?
            .query_map([], |row| row.get(0))?
            .collect::<Result<_, _>>()?;

        // A few people one at a time; many at once.
        let mut wanted: Vec<i64> = found
            .iter()
            .flat_map(|issue| [Some(issue.person), issue.other])
            .flatten()
            .collect();
        wanted.sort_unstable();
        wanted.dedup();
        let briefs: HashMap<i64, PersonBrief> = if wanted.len() > BRIEFS_ONE_BY_ONE {
            all_briefs(conn)?
        } else {
            wanted
                .into_iter()
                .map(|id| Ok((id, person_brief(conn, id)?)))
                .collect::<AppResult<_>>()?
        };
        let brief = |id: i64| briefs.get(&id).cloned().ok_or_else(|| person_missing(id));
        found
            .into_iter()
            .map(|issue| {
                let key = issue.key();
                Ok(Issue {
                    dismissed: dismissed.contains(&key),
                    key,
                    kind: issue.kind,
                    person: brief(issue.person)?,
                    other: issue.other.map(brief).transpose()?,
                    event: issue.event,
                    compared: issue.compared,
                    years: issue.years,
                })
            })
            .collect()
    }

    /// Marks a finding "not an error" (spec 7.1).
    pub fn dismiss_issue(&mut self, key: &str) -> AppResult<()> {
        let person = key_person(key)?;
        let known = self
            .conn
            .query_row(
                "SELECT id FROM dismissed_issue WHERE key = ?1",
                [key],
                |row| row.get::<_, i64>(0),
            )
            .optional()?;
        if known.is_some() {
            return Ok(());
        }
        let subject = main_name(&self.conn, person)?.short();
        self.edit(ChangeLabel::new(Action::DismissIssue, subject), |edit| {
            edit.insert("dismissed_issue", &[("key", Value::Text(key.to_string()))])?;
            Ok(())
        })
    }

    /// Shows a dismissed finding again.
    pub fn restore_issue(&mut self, key: &str) -> AppResult<()> {
        let person = key_person(key)?;
        let Some(id) = self
            .conn
            .query_row(
                "SELECT id FROM dismissed_issue WHERE key = ?1",
                [key],
                |row| row.get::<_, i64>(0),
            )
            .optional()?
        else {
            return Ok(());
        };
        let subject = main_name(&self.conn, person)
            .map(|name| name.short())
            .unwrap_or_default();
        self.edit(ChangeLabel::new(Action::RestoreIssue, subject), |edit| {
            edit.delete("dismissed_issue", id)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::dates::{Calendar, DateKind, day_number};
    use crate::tree::events::EventData;
    use crate::tree::families::{ChildData, ClanInherit, FamilyData, FamilyKind};
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};

    fn event(kind: EventKind, date: DateValue) -> EventData {
        EventData {
            date: Some(date),
            ..EventData::new(kind)
        }
    }

    fn in_year(kind: EventKind, in_year: i32) -> EventData {
        event(kind, date(DateKind::Plain, year(in_year)))
    }

    fn life(given: &str, sex: Sex, born: Option<i32>, died: Option<i32>) -> PersonData {
        let mut data = person(given, "");
        data.sex = sex;
        data.events = born
            .map(|born| in_year(EventKind::Birth, born))
            .into_iter()
            .chain(died.map(|died| in_year(EventKind::Death, died)))
            .collect();
        data
    }

    /// A couple with its events and its children with their relations.
    fn couple(
        tree: &mut TreeFile,
        partners: [i64; 2],
        events: Vec<EventData>,
        children: &[(i64, ChildRelation, ChildRelation)],
    ) -> i64 {
        tree.conn
            .execute(
                "INSERT INTO family (partner1_id, partner2_id) VALUES (?1, ?2)",
                partners,
            )
            .unwrap();
        let id = tree.conn.last_insert_rowid();
        let data = FamilyData {
            kind: FamilyKind::Marriage,
            partner1: Some(partners[0]),
            partner2: Some(partners[1]),
            events,
            children: children
                .iter()
                .map(|&(person_id, relation1, relation2)| ChildData {
                    person_id,
                    relation1,
                    relation2,
                    inherit1: ClanInherit::Auto,
                    inherit2: ClanInherit::Auto,
                })
                .collect(),
            note: String::new(),
            citations: Vec::new(),
        };
        tree.update_family(id, data).unwrap();
        id
    }

    fn summary(issues: &[Issue]) -> Vec<(IssueKind, String, String, Option<i64>)> {
        issues
            .iter()
            .map(|issue| {
                (
                    issue.kind,
                    issue.person.name.given.clone(),
                    issue
                        .other
                        .as_ref()
                        .map(|other| other.name.given.clone())
                        .unwrap_or_default(),
                    issue.years,
                )
            })
            .collect()
    }

    #[test]
    fn finds_dates_and_ages_that_cannot_be() {
        use ChildRelation::{Adopted, Biological, Unknown};
        use IssueKind::*;
        let (_dir, mut tree) = new_tree();
        let mut add = |data: PersonData| tree.create_person(data).unwrap();
        add(life("Стоян", Sex::Male, Some(1900), Some(1890)));
        add(life("Петко", Sex::Male, Some(1850), Some(1985)));
        // "About 1890" may be 1885: no mistake.
        let mut vela = life("Вела", Sex::Female, None, Some(1889));
        vela.events
            .push(event(EventKind::Birth, date(DateKind::About, year(1890))));
        add(vela);
        let mut ziva = life("Жива", Sex::Female, Some(1880), None);
        ziva.living = LivingStatus::Living;
        add(ziva);
        let mut rayna = life("Райна", Sex::Female, Some(1900), Some(1950));
        rayna.events.extend([
            in_year(EventKind::Baptism, 1899),
            in_year(EventKind::Burial, 1951),
            in_year(EventKind::Residence, 2100),
        ]);
        add(rayna);
        let ivan = add(life("Иван", Sex::Male, Some(1900), Some(1950)));
        let maria = add(life("Мария", Sex::Female, Some(1890), Some(1960)));
        let anna = add(life("Анна", Sex::Female, Some(1948), None));
        let boris = add(life("Борис", Sex::Male, Some(1952), None));
        let tsvetan = add(life("Цветан", Sex::Male, Some(1895), None));
        let deyan = add(life("Деян", Sex::Male, Some(1895), None));
        let georgi = add(life("Георги", Sex::Male, Some(1900), None));
        let elena = add(life("Елена", Sex::Female, Some(1890), Some(1920)));
        let zlata = add(life("Злата", Sex::Female, Some(1925), None));
        let todor = add(life("Тодор", Sex::Male, Some(1910), None));
        let x = add(life("Хикс", Sex::Male, None, None));
        let y = add(life("Игрек", Sex::Male, None, None));
        couple(
            &mut tree,
            [ivan, maria],
            vec![in_year(EventKind::ChurchMarriage, 1915)],
            &[
                (anna, Biological, Biological),
                (boris, Biological, Adopted),
                (tsvetan, Adopted, Adopted),
                (deyan, Unknown, Adopted),
            ],
        );
        couple(
            &mut tree,
            [georgi, elena],
            vec![
                in_year(EventKind::CivilMarriage, 1912),
                in_year(EventKind::Divorce, 1930),
                in_year(EventKind::Engagement, 2100),
            ],
            &[
                (zlata, Biological, Biological),
                (todor, Biological, Adopted),
            ],
        );
        // Imported data can have a loop: Хикс is Игрек's father and his son.
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id) VALUES (100, {x}), (101, {y});
                 INSERT INTO family_child (family_id, person_id) VALUES (100, {y}), (101, {x});"
            ))
            .unwrap();

        let issues = tree.check_tree(CheckSettings::default()).unwrap();
        let ziva_years = whole_years(day_number(Calendar::Gregorian, 1880, 1, 1), today());
        let text = |given: &str| given.to_string();
        assert_eq!(
            summary(&issues),
            vec![
                (DeathBeforeBirth, text("Стоян"), text(""), None),
                (EventBeforeBirth, text("Райна"), text(""), None),
                (EventAfterDeath, text("Райна"), text(""), None),
                (TooOld, text("Петко"), text(""), Some(135)),
                (LivingTooOld, text("Жива"), text(""), Some(ziva_years)),
                (ParentBornAfterChild, text("Иван"), text("Деян"), None),
                (ParentTooYoung, text("Георги"), text("Тодор"), Some(10)),
                (MotherTooOld, text("Мария"), text("Анна"), Some(58)),
                (BornAfterMotherDeath, text("Злата"), text("Елена"), None),
                (BornAfterFatherDeath, text("Борис"), text("Иван"), None),
                (CoupleEventAfterDeath, text("Елена"), text("Георги"), None),
                (CoupleEventAfterDeath, text("Елена"), text("Георги"), None),
                (MarriedTooYoung, text("Георги"), text("Елена"), Some(12)),
                (FutureEvent, text("Райна"), text(""), None),
                (FutureEvent, text("Георги"), text("Елена"), None),
                (OwnAncestor, text("Хикс"), text(""), None),
                (OwnAncestor, text("Игрек"), text(""), None),
            ]
        );
        let death = &issues[0];
        assert_eq!(death.event.as_ref().unwrap().kind, EventKind::Death);
        assert_eq!(death.compared, Some(date(DateKind::Plain, year(1900))));
        assert!(issues.iter().all(|issue| !issue.dismissed));

        // Higher thresholds: no more old people.
        let lenient = CheckSettings {
            max_age: 150,
            max_mother_age: 60,
            ..CheckSettings::default()
        };
        let kinds: Vec<IssueKind> = tree
            .check_tree(lenient)
            .unwrap()
            .iter()
            .map(|issue| issue.kind)
            .collect();
        assert!(!kinds.contains(&TooOld) && !kinds.contains(&LivingTooOld));
        assert!(!kinds.contains(&MotherTooOld));
        let wrong = CheckSettings {
            max_age: -1,
            ..CheckSettings::default()
        };
        assert_eq!(
            tree.check_tree(wrong).unwrap_err().code,
            ErrorCode::InvalidInput
        );
    }

    #[test]
    fn findings_are_dismissed_and_restored_in_undo_steps() {
        let (_dir, mut tree) = new_tree();
        let stoyan = tree
            .create_person(life("Стоян", Sex::Male, Some(1900), Some(1890)))
            .unwrap();
        let key = tree.check_tree(CheckSettings::default()).unwrap()[0]
            .key
            .clone();
        assert_eq!(key, format!("deathBeforeBirth:{stoyan}::2"));

        tree.dismiss_issue(&key).unwrap();
        assert!(tree.check_tree(CheckSettings::default()).unwrap()[0].dismissed);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::DismissIssue, "Стоян"))
        );
        // Twice is once.
        tree.dismiss_issue(&key).unwrap();
        tree.undo().unwrap();
        assert!(!tree.check_tree(CheckSettings::default()).unwrap()[0].dismissed);
        tree.redo().unwrap();

        tree.restore_issue(&key).unwrap();
        assert!(!tree.check_tree(CheckSettings::default()).unwrap()[0].dismissed);
        tree.dismiss_issue(&key).unwrap();

        // Deleting the person forgets what was dismissed about them.
        tree.delete_person(stoyan).unwrap();
        let left: i64 = tree
            .conn
            .query_row("SELECT count(*) FROM dismissed_issue", [], |row| row.get(0))
            .unwrap();
        assert_eq!(left, 0);

        for bad in ["", "nothing:1::", "deathBeforeBirth:x::"] {
            assert_eq!(
                tree.dismiss_issue(bad).unwrap_err().code,
                ErrorCode::InvalidInput
            );
        }
    }

    #[test]
    fn inexact_dates_count_with_all_they_can_mean() {
        let plain = date(DateKind::Plain, year(1890));
        let (first, last) = plain.bounds();
        assert_eq!(whole_years(first.unwrap(), last.unwrap()), 0);
        let about = date(DateKind::About, year(1890)).bounds();
        assert_eq!(whole_years(about.0.unwrap(), first.unwrap()), 5);
        assert_eq!(date(DateKind::Before, year(1890)).bounds().0, None);
        assert_eq!(date(DateKind::After, year(1890)).bounds().1, None);
        assert_eq!(whole_years(last.unwrap(), first.unwrap()), 0);
        assert_eq!(whole_years(first.unwrap() + 400, first.unwrap()), -1);
    }

    #[test]
    fn a_birth_registered_before_it_happened_is_found() {
        let day = |month, day| date(DateKind::Plain, on(1890, month, day));
        let text = DateValue {
            kind: DateKind::Text,
            start: None,
            text: "преди войната".into(),
            ..day(1, 1)
        };
        for (registered, found) in [
            (day(3, 4), true),
            (date(DateKind::Before, on(1890, 3, 5)), true),
            (day(3, 5), false),
            (day(4, 12), false),
            // Can still be the same day or later.
            (date(DateKind::About, on(1890, 3, 1)), false),
            (date(DateKind::Plain, year(1890)), false),
            (text, false),
        ] {
            let (_dir, mut tree) = new_tree();
            let mut data = person("Иван", "");
            data.events = vec![EventData {
                registered: Some(registered.clone()),
                ..event(EventKind::Birth, day(3, 5))
            }];
            tree.create_person(data).unwrap();
            let issues = tree.check_tree(CheckSettings::default()).unwrap();
            assert_eq!(issues.len(), usize::from(found), "{registered:?}");
            if found {
                assert_eq!(issues[0].kind, IssueKind::RegisteredBeforeBirth);
                assert_eq!(issues[0].event.as_ref().unwrap().kind, EventKind::Birth);
                assert_eq!(issues[0].compared, Some(registered));
            }
        }
    }

    #[test]
    fn a_marriage_with_both_rites_gives_one_finding() {
        let (_dir, mut tree) = new_tree();
        let ivan = life("Иван", Sex::Male, Some(1880), Some(1910));
        let ivan = tree.create_person(ivan).unwrap();
        let maria = life("Мария", Sex::Female, Some(1885), None);
        let maria = tree.create_person(maria).unwrap();
        let both = EventData {
            both_rites: true,
            ..in_year(EventKind::CivilMarriage, 1920)
        };
        couple(&mut tree, [ivan, maria], vec![both], &[]);
        let issues: Vec<Issue> = tree
            .check_tree(CheckSettings::default())
            .unwrap()
            .into_iter()
            .filter(|issue| issue.kind == IssueKind::CoupleEventAfterDeath)
            .collect();
        assert_eq!(issues.len(), 1);
        assert!(issues[0].event.as_ref().unwrap().both_rites);
    }
}
