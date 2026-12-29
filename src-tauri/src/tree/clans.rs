//! Clans ("джинс", spec 5.13): who has which one.
//!
//! A clan given to somebody passes down the father line, so it is computed on every read
//! and never copied. The file keeps only what the user chose: the clans given by hand
//! (grants), those taken off although the father has them (removals) and, for each link
//! between a child and a parent, whether the child inherits ([`ClanInherit`]). This is
//! the only place that knows the rule; everything else asks [`Lines`].

use super::exchange::clip;
use super::families::{ClanInherit, PersonBrief, person_brief};
use super::history::{Action, ChangeLabel, Edit};
use super::labels::LABEL_COLORS;
use super::people::{Sex, main_name, person_exists, person_missing};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

/// Longest clan name, in characters.
pub const MAX_CLAN_CHARS: usize = 50;
/// Longest note of a clan, in characters.
pub const MAX_CLAN_NOTE_CHARS: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClanData {
    pub name: String,
    /// One of [`LABEL_COLORS`].
    pub color: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Clan {
    pub id: i64,
    #[serde(flatten)]
    pub data: ClanData,
}

/// A clan that a person has.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeldClan {
    pub clan_id: i64,
    /// The nearest man up the father line who has the clan by hand; none when this
    /// person has it by hand.
    pub founder: Option<i64>,
}

/// The clans of the tree and who has them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Clans {
    /// By id (the UI sorts by name).
    pub clans: Vec<Clan>,
    /// Everybody with a clan, each clan in the order of `clans`.
    pub people: Holders,
    /// The people that `people` names as founders.
    pub founders: BTreeMap<i64, PersonBrief>,
}

/// The clans of each person who has any, by clan id.
pub type Holders = BTreeMap<i64, Vec<HeldClan>>;

/// How this person has this clan, if at all.
pub(super) fn held(holders: &Holders, person: i64, clan: i64) -> Option<HeldClan> {
    holders
        .get(&person)?
        .iter()
        .copied()
        .find(|held| held.clan_id == clan)
}

/// A child with one of its parents.
#[derive(Debug, Clone, Copy)]
pub(super) struct Link {
    pub family: i64,
    pub child: i64,
    pub parent: i64,
    /// Whether the parent is a man, so a clan could come from him.
    pub father: bool,
    /// Whether the child gets the clans of this parent.
    pub inherits: bool,
}

/// Everything that decides who has which clan, read at once.
pub(super) struct Lines {
    pub links: Vec<Link>,
    /// (person, clan) → true for a grant, false for a removal.
    pub marks: BTreeMap<(i64, i64), bool>,
}

impl Lines {
    pub fn load(conn: &Connection) -> AppResult<Self> {
        let mut links = Vec::new();
        for (partner, relation, inherit) in [
            ("partner1_id", "relation1", "inherit1"),
            ("partner2_id", "relation2", "inherit2"),
        ] {
            let mut stmt = conn.prepare_cached(&format!(
                "SELECT family.id, family_child.person_id, person.id, person.sex,
                        {relation}, {inherit}
                 FROM family_child
                 JOIN family ON family.id = family_child.family_id
                 JOIN person ON person.id = family.{partner}"
            ))?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    (row.get(0)?, row.get(1)?, row.get(2)?),
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                ))
            })?;
            for row in rows {
                let ((family, child, parent), sex, relation, inherit) = row?;
                let relation = super::families::ChildRelation::parse(&relation)?;
                let father = Sex::parse(&sex)? == Sex::Male;
                links.push(Link {
                    family,
                    child,
                    parent,
                    father,
                    inherits: father && ClanInherit::parse(&inherit)?.inherits(relation),
                });
            }
        }
        let marks = conn
            .prepare_cached("SELECT person_id, clan_id, granted FROM person_clan")?
            .query_map([], |row| Ok(((row.get(0)?, row.get(1)?), row.get(2)?)))?
            .collect::<Result<_, _>>()?;
        Ok(Self { links, marks })
    }

    /// Who has which clan. For each clan a walk down the father line from everybody
    /// with a grant at once, so the first to reach a person is the nearest founder.
    /// Everybody is visited once, which also ends the loops an import can bring.
    pub fn holders(&self) -> Holders {
        let mut children: HashMap<i64, Vec<i64>> = HashMap::new();
        for link in self.links.iter().filter(|link| link.inherits) {
            children.entry(link.parent).or_default().push(link.child);
        }
        for list in children.values_mut() {
            list.sort_unstable();
        }
        let mut granted: BTreeMap<i64, Vec<i64>> = BTreeMap::new();
        for (&(person, clan), &grant) in &self.marks {
            if grant {
                granted.entry(clan).or_default().push(person);
            }
        }

        let mut holders = Holders::new();
        for (clan_id, people) in granted {
            let mut seen: HashSet<i64> = people.iter().copied().collect();
            let mut queue: VecDeque<(i64, i64)> = VecDeque::new();
            for &person in &people {
                let founder = None;
                holders
                    .entry(person)
                    .or_default()
                    .push(HeldClan { clan_id, founder });
                queue.push_back((person, person));
            }
            while let Some((person, founder)) = queue.pop_front() {
                for &child in children.get(&person).into_iter().flatten() {
                    if self.marks.contains_key(&(child, clan_id)) || !seen.insert(child) {
                        continue; // Taken off, given by hand, or already reached.
                    }
                    holders.entry(child).or_default().push(HeldClan {
                        clan_id,
                        founder: Some(founder),
                    });
                    queue.push_back((child, founder));
                }
            }
        }
        holders
    }
}

/// Who has which clan now.
pub(super) fn holders(conn: &Connection) -> AppResult<Holders> {
    if !any_marks(conn)? {
        return Ok(Holders::new());
    }
    Ok(Lines::load(conn)?.holders())
}

fn any_marks(conn: &Connection) -> AppResult<bool> {
    Ok(
        conn.query_row("SELECT EXISTS (SELECT 1 FROM person_clan)", [], |row| {
            row.get(0)
        })?,
    )
}

fn missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("clan {id} does not exist"),
    )
}

fn clan_row(conn: &Connection, id: i64) -> AppResult<Option<ClanData>> {
    Ok(conn
        .prepare_cached("SELECT name, color, note FROM clan WHERE id = ?1")?
        .query_row([id], |row| {
            Ok(ClanData {
                name: row.get(0)?,
                color: row.get(1)?,
                note: row.get(2)?,
            })
        })
        .optional()?)
}

/// Every clan, by id.
pub(super) fn all_clans(conn: &Connection) -> AppResult<Vec<Clan>> {
    let mut stmt = conn.prepare_cached("SELECT id, name, color, note FROM clan ORDER BY id")?;
    let rows = stmt.query_map([], |row| {
        Ok(Clan {
            id: row.get(0)?,
            data: ClanData {
                name: row.get(1)?,
                color: row.get(2)?,
                note: row.get(3)?,
            },
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Trims the texts and checks that the name is new (ignoring case) and the colour known.
fn cleaned(conn: &Connection, data: ClanData, id: Option<i64>) -> AppResult<ClanData> {
    let name = trimmed_text(&data.name, MAX_CLAN_CHARS, "clan name")?;
    if name.is_empty() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "the clan has no name",
        ));
    }
    if !LABEL_COLORS.contains(&data.color.as_str()) {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            format!("unknown clan colour {:?}", data.color),
        ));
    }
    let wanted = name.to_lowercase();
    if let Some(other) = all_clans(conn)?
        .into_iter()
        .find(|clan| Some(clan.id) != id && clan.data.name.to_lowercase() == wanted)
    {
        return Err(AppError::new(
            ErrorCode::AlreadyExists,
            format!("there is already a clan {:?}", other.data.name),
        ));
    }
    Ok(ClanData {
        name,
        color: data.color,
        note: trimmed_text(&data.note, MAX_CLAN_NOTE_CHARS, "clan note")?,
    })
}

fn clan_values(data: &ClanData) -> [(&'static str, Value); 3] {
    [
        ("name", Value::Text(data.name.clone())),
        ("color", Value::Text(data.color.clone())),
        ("note", Value::Text(data.note.clone())),
    ]
}

/// Adds a (cleaned) clan.
pub(super) fn insert_clan(edit: &mut Edit<'_>, data: &ClanData) -> AppResult<i64> {
    edit.insert("clan", &clan_values(data))
}

fn mark_ids(conn: &Connection, column: &str, id: i64) -> AppResult<Vec<i64>> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT id FROM person_clan WHERE {column} = ?1 ORDER BY id"
        ))?
        .query_map([id], |row| row.get(0))?
        .collect::<Result<_, _>>()?)
}

/// Sets what the user chose for a person and a clan: a grant, a removal or nothing.
pub(super) fn set_mark(
    edit: &mut Edit<'_>,
    person: i64,
    clan: i64,
    mark: Option<bool>,
) -> AppResult<()> {
    let row: Option<i64> = edit
        .conn()
        .prepare_cached("SELECT id FROM person_clan WHERE person_id = ?1 AND clan_id = ?2")?
        .query_row([person, clan], |row| row.get(0))
        .optional()?;
    match (row, mark) {
        (Some(id), Some(granted)) => {
            edit.update("person_clan", id, &[("granted", i64::from(granted).into())])
        }
        (Some(id), None) => edit.delete("person_clan", id),
        (None, Some(granted)) => {
            edit.insert(
                "person_clan",
                &[
                    ("person_id", person.into()),
                    ("clan_id", clan.into()),
                    ("granted", i64::from(granted).into()),
                ],
            )?;
            Ok(())
        }
        (None, None) => Ok(()),
    }
}

/// What a file says about the clans of a person.
pub(super) struct ClanFacts<'a> {
    pub person: i64,
    /// The names of all clans the person has, however they came by them.
    pub clans: &'a [String],
    /// Whether a clan that is not in `clans` is one the person does not have.
    pub complete: bool,
}

/// Turns the clans people have into the clans they were given (spec 8.1.2): one that the
/// father line brings anyway stays inherited, the rest are by hand. Somebody who for sure
/// lacks a clan of an inheriting father gets a removal. Call it after the couples are in.
pub(super) fn import_clans(edit: &mut Edit<'_>, facts: &[ClanFacts<'_>]) -> AppResult<()> {
    // The clans by lower-case name, in the order the file names them.
    let mut order: Vec<(String, BTreeSet<i64>)> = Vec::new();
    let mut by_name: HashMap<String, usize> = HashMap::new();
    for fact in facts {
        for name in fact.clans {
            let name = clip(name, MAX_CLAN_CHARS);
            if name.is_empty() {
                continue;
            }
            let at = *by_name.entry(name.to_lowercase()).or_insert_with(|| {
                order.push((name.clone(), BTreeSet::new()));
                order.len() - 1
            });
            order[at].1.insert(fact.person);
        }
    }
    if order.is_empty() {
        return Ok(());
    }

    let complete: HashSet<i64> = facts
        .iter()
        .filter(|fact| fact.complete)
        .map(|fact| fact.person)
        .collect();
    let mut children: HashMap<i64, Vec<i64>> = HashMap::new();
    for link in Lines::load(edit.conn())?.links {
        if link.inherits {
            children.entry(link.parent).or_default().push(link.child);
        }
    }
    // Adds to `found` everybody the clan reaches from `start`, except those in `stop`.
    let walk = |start: i64, found: &mut HashSet<i64>, stop: &dyn Fn(i64) -> bool| {
        let mut left = vec![start];
        found.insert(start);
        while let Some(person) = left.pop() {
            for &child in children.get(&person).into_iter().flatten() {
                if !stop(child) && found.insert(child) {
                    left.push(child);
                }
            }
        }
    };

    for (index, (name, have)) in order.iter().enumerate() {
        let data = ClanData {
            name: name.clone(),
            color: LABEL_COLORS[index % LABEL_COLORS.len()].to_string(),
            note: String::new(),
        };
        let clan = insert_clan(edit, &data)?;
        let lacks = |person: i64| complete.contains(&person) && !have.contains(&person);

        // Everybody who has it, or may: the file says nothing of some.
        let mut reach = HashSet::new();
        for &person in have {
            if !reach.contains(&person) {
                walk(person, &mut reach, &lacks);
            }
        }
        let below: BTreeSet<i64> = reach
            .iter()
            .filter_map(|person| children.get(person))
            .flatten()
            .copied()
            .collect();
        for &person in below.iter().filter(|&&person| lacks(person)) {
            set_mark(edit, person, clan, Some(false))?;
        }

        // First those with no father to get it from. Who is left after them comes from a
        // circle of fathers (a broken file), which a grant to one of them fills.
        let mut held = HashSet::new();
        let tops = have.iter().filter(|person| !below.contains(person));
        for &person in tops.chain(have) {
            if !held.contains(&person) {
                set_mark(edit, person, clan, Some(true))?;
                walk(person, &mut held, &lacks);
            }
        }
    }
    Ok(())
}

/// Runs a change that takes links between a father and a child away (or a whole person,
/// `deleted`) so that nobody loses a clan by it: a child that had a clan through a link
/// that is gone gets it by hand (spec 5.13). Returns how many people would have lost one.
///
/// Every way to remove such a link must go through here. What the user changes on a link
/// that stays (relation, "inherits the clan") or in a person's sex is followed as usual.
pub(super) fn keep_clans<T>(
    edit: &mut Edit<'_>,
    deleted: Option<i64>,
    change: impl FnOnce(&mut Edit<'_>) -> AppResult<T>,
) -> AppResult<(T, usize)> {
    if !any_marks(edit.conn())? {
        return Ok((change(edit)?, 0));
    }
    let lines = Lines::load(edit.conn())?;
    let before = lines.holders();
    let value = change(edit)?;

    let left = Lines::load(edit.conn())?;
    let lost = left.holders();
    let key = |link: &Link| (link.family, link.child, link.parent);
    let kept: HashSet<_> = left.links.iter().map(key).collect();
    let mut given = false;
    for link in lines.links.iter().filter(|link| link.inherits) {
        if kept.contains(&key(link)) || Some(link.child) == deleted {
            continue;
        }
        for clan in before.get(&link.parent).into_iter().flatten() {
            let clan = clan.clan_id;
            if held(&before, link.child, clan).is_some() && held(&lost, link.child, clan).is_none()
            {
                set_mark(edit, link.child, clan, Some(true))?;
                given = true;
            }
        }
    }
    if !given {
        return Ok((value, 0));
    }
    let saved = holders(edit.conn())?
        .iter()
        .filter(|(person, clans)| {
            clans
                .iter()
                .any(|clan| held(&lost, **person, clan.clan_id).is_none())
        })
        .count();
    Ok((value, saved))
}

/// Forgets what was chosen for a person (when the person is deleted).
pub(super) fn remove_person_clans(edit: &mut Edit<'_>, person: i64) -> AppResult<()> {
    for id in mark_ids(edit.conn(), "person_id", person)? {
        edit.delete("person_clan", id)?;
    }
    Ok(())
}

/// Joins the clans of two people being merged (spec 7.2): what either had before stays,
/// so a removal is kept only where nobody had the clan. Call it after the couples and
/// the parents are joined, before `other` is deleted. `dropped` are the children who
/// were in both of two joined couples and so lost one link.
pub(super) fn merge_person_clans(
    edit: &mut Edit<'_>,
    before: &Holders,
    keep: i64,
    other: i64,
    dropped: &[i64],
) -> AppResult<()> {
    if !any_marks(edit.conn())? {
        return Ok(());
    }
    let marks = Lines::load(edit.conn())?.marks;
    let mut had: BTreeSet<i64> = BTreeSet::new();
    for person in [keep, other] {
        had.extend(before.get(&person).into_iter().flatten().map(|h| h.clan_id));
    }
    for &(person, clan) in marks.keys() {
        if person != keep && person != other {
            continue;
        }
        let mark = [keep, other]
            .iter()
            .filter_map(|&person| marks.get(&(person, clan)).copied())
            .max();
        set_mark(edit, other, clan, None)?;
        let mark = mark.filter(|&granted| granted || !had.contains(&clan));
        set_mark(edit, keep, clan, mark)?;
    }
    let now = holders(edit.conn())?;
    for clan in had {
        if held(&now, keep, clan).is_none() {
            set_mark(edit, keep, clan, Some(true))?;
        }
    }
    // Only what the lost link brought: a father who is a woman now passes nothing.
    for &child in dropped {
        let lines = Lines::load(edit.conn())?;
        let now = lines.holders();
        for clan in before.get(&child).into_iter().flatten() {
            let clan = clan.clan_id;
            let father_has = lines.links.iter().any(|link| {
                link.child == child && link.father && held(&now, link.parent, clan).is_some()
            });
            if father_has && held(&now, child, clan).is_none() {
                set_mark(edit, child, clan, Some(true))?;
            }
        }
    }
    Ok(())
}

impl TreeFile {
    /// The clans of the tree and who has them.
    pub fn clans(&self) -> AppResult<Clans> {
        let people = holders(&self.conn)?;
        let mut founders = BTreeMap::new();
        for founder in people.values().flatten().filter_map(|held| held.founder) {
            if let Entry::Vacant(entry) = founders.entry(founder) {
                entry.insert(person_brief(&self.conn, founder)?);
            }
        }
        Ok(Clans {
            clans: all_clans(&self.conn)?,
            people,
            founders,
        })
    }

    /// Creates a clan and, from the profile, gives it to that person: one undo step.
    pub fn create_clan(&mut self, data: ClanData, person: Option<i64>) -> AppResult<i64> {
        if let Some(person) = person
            && !person_exists(&self.conn, person)?
        {
            return Err(person_missing(person));
        }
        let data = cleaned(&self.conn, data, None)?;
        self.edit(
            ChangeLabel::new(Action::AddClan, data.name.clone()),
            |edit| {
                let id = insert_clan(edit, &data)?;
                if let Some(person) = person {
                    set_mark(edit, person, id, Some(true))?;
                }
                Ok(id)
            },
        )
    }

    pub fn update_clan(&mut self, id: i64, data: ClanData) -> AppResult<()> {
        clan_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
        let data = cleaned(&self.conn, data, Some(id))?;
        self.edit(
            ChangeLabel::new(Action::EditClan, data.name.clone()),
            |edit| edit.update("clan", id, &clan_values(&data)),
        )
    }

    /// Deletes a clan and takes it off everybody.
    pub fn delete_clan(&mut self, id: i64) -> AppResult<()> {
        let old = clan_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
        self.edit(ChangeLabel::new(Action::DeleteClan, old.name), |edit| {
            for mark in mark_ids(edit.conn(), "clan_id", id)? {
                edit.delete("person_clan", mark)?;
            }
            edit.delete("clan", id)
        })
    }

    /// Gives a person a clan. One that was taken off comes back as inherited, if the
    /// father still has it.
    pub fn add_person_clan(&mut self, person: i64, clan: i64) -> AppResult<()> {
        self.change_person_clan(person, clan, true)
    }

    /// Takes a clan off a person, and so off those who inherit it through them.
    pub fn remove_person_clan(&mut self, person: i64, clan: i64) -> AppResult<()> {
        self.change_person_clan(person, clan, false)
    }

    fn change_person_clan(&mut self, person: i64, clan: i64, wanted: bool) -> AppResult<()> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        clan_row(&self.conn, clan)?.ok_or_else(|| missing(clan))?;
        let has = |conn: &Connection| Ok(held(&holders(conn)?, person, clan).is_some());
        let before: AppResult<bool> = has(&self.conn);
        if before? == wanted {
            return Ok(());
        }
        let subject = main_name(&self.conn, person)?.short();
        self.edit(ChangeLabel::new(Action::EditClans, subject), |edit| {
            // Without a mark the father line decides; only another wish needs a mark.
            set_mark(edit, person, clan, None)?;
            if has(edit.conn())? != wanted {
                set_mark(edit, person, clan, Some(wanted))?;
            }
            Ok(())
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::tree::families::{
        ChildData, ChildRelation, FamilyData, NewRelative, RelativeKind, RelativeRef,
    };
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};

    pub fn clan(name: &str) -> ClanData {
        ClanData {
            name: name.into(),
            color: "green".into(),
            note: String::new(),
        }
    }

    fn named(given: &str, sex: Sex) -> PersonData {
        PersonData {
            sex,
            ..person(given, "")
        }
    }

    pub fn man(tree: &mut TreeFile, given: &str) -> i64 {
        tree.create_person(named(given, Sex::Male)).unwrap()
    }

    pub fn child(tree: &mut TreeFile, parent: i64, given: &str, sex: Sex) -> i64 {
        tree.add_relative(
            parent,
            NewRelative {
                kind: RelativeKind::Child,
                person: RelativeRef::New(Box::new(named(given, sex))),
                family_id: None,
                relation: ChildRelation::Biological,
            },
        )
        .unwrap()
    }

    pub fn son(tree: &mut TreeFile, parent: i64, given: &str) -> i64 {
        child(tree, parent, given, Sex::Male)
    }

    /// Adds somebody already in the tree as a father.
    fn father(tree: &mut TreeFile, child: i64, parent: i64, relation: ChildRelation) {
        tree.add_relative(
            child,
            NewRelative {
                kind: RelativeKind::Father,
                person: RelativeRef::Existing(parent),
                family_id: None,
                relation,
            },
        )
        .unwrap();
    }

    /// "Желеви" by hand, "Желеви от Петър" inherited.
    pub fn clans_of(tree: &TreeFile, person: i64) -> Vec<String> {
        let all = tree.clans().unwrap();
        all.people
            .get(&person)
            .into_iter()
            .flatten()
            .map(|held| {
                let clan = all.clans.iter().find(|c| c.id == held.clan_id).unwrap();
                match held.founder {
                    None => clan.data.name.clone(),
                    Some(id) => format!("{} от {}", clan.data.name, all.founders[&id].name.given),
                }
            })
            .collect()
    }

    /// The couples a person is a partner in.
    pub fn couples(tree: &TreeFile, person: i64) -> Vec<i64> {
        let family = tree.person_family(person).unwrap();
        family.couples.iter().map(|couple| couple.id).collect()
    }

    fn change_couple(tree: &mut TreeFile, id: i64, change: impl FnOnce(&mut FamilyData)) {
        let mut data = tree.get_family(id).unwrap().data;
        change(&mut data);
        tree.update_family(id, data).unwrap();
    }

    const NONE: [&str; 0] = [];

    /// Петър (Желеви) → Иван → Стоян.
    fn line() -> (tempfile::TempDir, TreeFile, [i64; 3], i64) {
        let (dir, mut tree) = new_tree();
        let petar = man(&mut tree, "Петър");
        let ivan = son(&mut tree, petar, "Иван");
        let stoyan = son(&mut tree, ivan, "Стоян");
        let id = tree.create_clan(clan("Желеви"), Some(petar)).unwrap();
        (dir, tree, [petar, ivan, stoyan], id)
    }

    #[test]
    fn a_clan_passes_down_the_father_line_only() {
        let (_dir, mut tree, [petar, ivan, stoyan], _) = line();
        let ana = child(&mut tree, petar, "Ана", Sex::Female);
        let of_ana = son(&mut tree, ana, "Коста");
        let other = child(&mut tree, petar, "Х", Sex::Other);
        let of_other = son(&mut tree, other, "Y");
        assert_eq!(clans_of(&tree, petar), ["Желеви"]);
        for person in [ivan, stoyan, ana, other] {
            assert_eq!(clans_of(&tree, person), ["Желеви от Петър"]);
        }
        for person in [of_ana, of_other] {
            assert_eq!(clans_of(&tree, person), NONE);
        }
        // A son added later has it at once, and his father's sex decides.
        let late = son(&mut tree, stoyan, "Димитър");
        assert_eq!(clans_of(&tree, late), ["Желеви от Петър"]);
        tree.update_person(stoyan, named("Стоян", Sex::Unknown))
            .unwrap();
        assert_eq!(clans_of(&tree, late), NONE);
        assert_eq!(clans_of(&tree, stoyan), ["Желеви от Петър"]);
    }

    #[test]
    fn the_link_says_whether_the_child_inherits() {
        let (_dir, mut tree, [petar, _, _], _) = line();
        let adopted = man(&mut tree, "Христо");
        father(&mut tree, adopted, petar, ChildRelation::Adopted);
        assert_eq!(clans_of(&tree, adopted), NONE);
        let family = *couples(&tree, petar).last().unwrap();
        let set = |tree: &mut TreeFile, change: &dyn Fn(&mut ChildData)| {
            change_couple(tree, family, |data| {
                let child = data.children.iter_mut().find(|c| c.person_id == adopted);
                change(child.unwrap());
            });
        };
        set(&mut tree, &|child| child.inherit1 = ClanInherit::On);
        assert_eq!(clans_of(&tree, adopted), ["Желеви от Петър"]);
        set(&mut tree, &|child| child.inherit1 = ClanInherit::Auto);
        for (relation, inherits) in [
            (ChildRelation::Unknown, true),
            (ChildRelation::Step, false),
            (ChildRelation::Biological, true),
            (ChildRelation::Foster, false),
        ] {
            set(&mut tree, &|child| child.relation1 = relation);
            assert_eq!(clans_of(&tree, adopted).len() == 1, inherits);
        }
        set(&mut tree, &|child| {
            child.relation1 = ChildRelation::Biological;
            child.inherit1 = ClanInherit::Off;
        });
        assert_eq!(clans_of(&tree, adopted), NONE);
    }

    #[test]
    fn two_fathers_give_all_their_clans_and_the_nearest_founder_is_named() {
        let (_dir, mut tree, [_, ivan, stoyan], zhelevi) = line();
        let second = man(&mut tree, "Васил");
        tree.create_clan(clan("Василеви"), Some(second)).unwrap();
        father(&mut tree, stoyan, second, ChildRelation::Unknown);
        assert_eq!(
            clans_of(&tree, stoyan),
            ["Желеви от Петър", "Василеви от Васил"]
        );
        // The second father is nearer than the grandfather.
        tree.add_person_clan(second, zhelevi).unwrap();
        assert_eq!(clans_of(&tree, stoyan)[0], "Желеви от Васил");
        assert_eq!(clans_of(&tree, ivan), ["Желеви от Петър"]);
    }

    #[test]
    fn a_removal_stops_the_line_and_adding_back_makes_it_inherited() {
        let (_dir, mut tree, [petar, ivan, stoyan], id) = line();
        let brother = son(&mut tree, petar, "Коста");
        tree.remove_person_clan(ivan, id).unwrap();
        assert_eq!(clans_of(&tree, ivan), NONE);
        assert_eq!(clans_of(&tree, stoyan), NONE);
        assert_eq!(clans_of(&tree, brother), ["Желеви от Петър"]);
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::EditClans, "Иван"))
        );
        tree.add_person_clan(ivan, id).unwrap();
        assert_eq!(clans_of(&tree, stoyan), ["Желеви от Петър"]);

        // Given by hand to somebody who then also inherits it: × takes both off.
        let nikola = man(&mut tree, "Никола");
        tree.add_person_clan(nikola, id).unwrap();
        father(&mut tree, nikola, petar, ChildRelation::Biological);
        assert_eq!(clans_of(&tree, nikola), ["Желеви"]);
        tree.remove_person_clan(nikola, id).unwrap();
        assert_eq!(clans_of(&tree, nikola), NONE);
        tree.undo().unwrap();
        assert_eq!(clans_of(&tree, nikola), ["Желеви"]);
        // Adding what one has is no change.
        tree.redo().unwrap();
        let state = tree.history_state();
        tree.remove_person_clan(nikola, id).unwrap();
        assert_eq!(tree.history_state(), state);
    }

    #[test]
    fn a_loop_of_fathers_ends() {
        let (_dir, mut tree, [petar, _, stoyan], id) = line();
        // The app refuses this, but an import can bring it.
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id) VALUES (90, {stoyan});
                 INSERT INTO family_child (family_id, person_id) VALUES (90, {petar});"
            ))
            .unwrap();
        assert_eq!(clans_of(&tree, petar), ["Желеви"]);
        assert_eq!(clans_of(&tree, stoyan), ["Желеви от Петър"]);
        tree.remove_person_clan(petar, id).unwrap();
        assert_eq!(clans_of(&tree, stoyan), NONE);
    }

    #[test]
    fn the_list_of_clans_changes_in_undo_steps() {
        let (_dir, mut tree, [petar, ivan, stoyan], id) = line();
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddClan, "Желеви"))
        );
        tree.undo().unwrap();
        assert!(tree.clans().unwrap().clans.is_empty());
        assert_eq!(clans_of(&tree, petar), NONE);
        tree.redo().unwrap();

        let code = |tree: &mut TreeFile, data| tree.create_clan(data, None).unwrap_err().code;
        assert_eq!(code(&mut tree, clan(" желеви ")), ErrorCode::AlreadyExists);
        assert_eq!(code(&mut tree, clan(" ")), ErrorCode::InvalidInput);
        let mut black = clan("Друг");
        black.color = "black".into();
        assert_eq!(code(&mut tree, black), ErrorCode::InvalidInput);

        let changed = ClanData {
            name: "ЖЕЛЕВИ".into(),
            color: "red".into(),
            note: "от Баня".into(),
        };
        tree.update_clan(id, changed.clone()).unwrap();
        assert_eq!(tree.clans().unwrap().clans[0].data, changed);

        tree.remove_person_clan(stoyan, id).unwrap();
        tree.delete_clan(id).unwrap();
        assert!(tree.clans().unwrap().people.is_empty());
        tree.undo().unwrap();
        assert_eq!(clans_of(&tree, ivan), ["ЖЕЛЕВИ от Петър"]);
        assert_eq!(clans_of(&tree, stoyan), NONE);
    }

    /// Checks a preview against the change itself, and that one undo restores all.
    fn nobody_loses(
        tree: &mut TreeFile,
        count: usize,
        preview: impl Fn(&mut TreeFile) -> AppResult<usize>,
        change: impl Fn(&mut TreeFile) -> AppResult<()>,
    ) {
        let before = (tree.clans().unwrap(), tree.history_state());
        assert_eq!(preview(tree).unwrap(), count);
        assert_eq!((tree.clans().unwrap(), tree.history_state()), before);
        change(tree).unwrap();
        let after = tree.clans().unwrap();
        for person in before.0.people.keys() {
            let alive = person_exists(&tree.conn, *person).unwrap();
            assert_eq!(after.people.contains_key(person), alive, "{person}");
        }
        tree.undo().unwrap();
        assert_eq!(tree.clans().unwrap(), before.0);
        tree.redo().unwrap();
        assert_eq!(tree.clans().unwrap(), after);
    }

    #[test]
    fn deleting_a_founder_gives_the_clan_to_his_children() {
        let (_dir, mut tree, [petar, ivan, stoyan], id) = line();
        let brother = son(&mut tree, petar, "Коста");
        let without = son(&mut tree, petar, "Лазар");
        tree.remove_person_clan(without, id).unwrap();
        nobody_loses(
            &mut tree,
            3,
            |tree| tree.preview_delete_person(petar),
            |tree| tree.delete_person(petar),
        );
        assert_eq!(clans_of(&tree, ivan), ["Желеви"]);
        assert_eq!(clans_of(&tree, brother), ["Желеви"]);
        assert_eq!(clans_of(&tree, stoyan), ["Желеви от Иван"]);
        assert_eq!(clans_of(&tree, without), NONE);
        // Nobody has a clan through the last one.
        assert_eq!(tree.preview_delete_person(stoyan).unwrap(), 0);
    }

    #[test]
    fn deleting_a_man_in_the_middle_or_the_couple_keeps_the_clan() {
        let (_dir, mut tree, [petar, ivan, stoyan], _) = line();
        nobody_loses(
            &mut tree,
            1,
            |tree| tree.preview_delete_person(ivan),
            |tree| tree.delete_person(ivan),
        );
        assert_eq!(clans_of(&tree, stoyan), ["Желеви"]);
        tree.undo().unwrap();
        let couple = couples(&tree, petar)[0];
        nobody_loses(
            &mut tree,
            2,
            |tree| tree.preview_delete_family(couple),
            |tree| tree.delete_family(couple),
        );
        assert_eq!(clans_of(&tree, ivan), ["Желеви"]);
        assert_eq!(clans_of(&tree, stoyan), ["Желеви от Иван"]);
    }

    #[test]
    fn a_second_father_with_the_clan_needs_no_gift() {
        let (_dir, mut tree, [_, ivan, stoyan], id) = line();
        let second = man(&mut tree, "Васил");
        tree.add_person_clan(second, id).unwrap();
        father(&mut tree, stoyan, second, ChildRelation::Biological);
        assert_eq!(tree.preview_delete_person(ivan).unwrap(), 0);
        tree.delete_person(ivan).unwrap();
        assert_eq!(clans_of(&tree, stoyan), ["Желеви от Васил"]);
    }

    #[test]
    fn the_couple_form_keeps_clans_of_removed_links_only() {
        let (_dir, mut tree, [petar, ivan, stoyan], _) = line();
        let vasil = man(&mut tree, "Васил");
        let couple = couples(&tree, petar)[0];
        let data = tree.get_family(couple).unwrap().data;

        let without_child = FamilyData {
            children: Vec::new(),
            ..data.clone()
        };
        let replaced = FamilyData {
            partner1: Some(vasil),
            ..data.clone()
        };
        for data in [without_child, replaced] {
            nobody_loses(
                &mut tree,
                2,
                |tree| tree.preview_update_family(couple, data.clone()),
                |tree| tree.update_family(couple, data.clone()),
            );
            assert_eq!(clans_of(&tree, ivan), ["Желеви"]);
            tree.undo().unwrap();
        }

        // Swapped partners keep the link; a changed checkbox is the user's choice.
        let mut swapped = data.clone();
        (swapped.partner1, swapped.partner2) = (None, Some(petar));
        assert_eq!(tree.preview_update_family(couple, swapped).unwrap(), 0);
        let mut off = data;
        off.children[0].inherit1 = ClanInherit::Off;
        assert_eq!(tree.preview_update_family(couple, off.clone()).unwrap(), 0);
        tree.update_family(couple, off).unwrap();
        assert_eq!(clans_of(&tree, stoyan), NONE);
    }

    #[test]
    fn a_new_father_does_not_get_the_choice_for_the_old_one() {
        let (_dir, mut tree, [petar, ivan, _], id) = line();
        let couple = couples(&tree, petar)[0];
        change_couple(&mut tree, couple, |data| {
            data.children[0].inherit1 = ClanInherit::Off;
        });
        // A second child keeps the couple when the father goes.
        son(&mut tree, petar, "Коста");
        tree.delete_person(petar).unwrap();
        let child = &tree.get_family(couple).unwrap().data.children[0];
        assert_eq!(child.inherit1, ClanInherit::Auto);
        let vasil = man(&mut tree, "Васил");
        tree.add_person_clan(vasil, id).unwrap();
        father(&mut tree, ivan, vasil, ChildRelation::Biological);
        assert_eq!(clans_of(&tree, ivan), ["Желеви от Васил"]);
    }

    #[test]
    fn finds_the_clans_of_ten_thousand_people_quickly() {
        const PEOPLE: i64 = 10_000;
        const LINE: i64 = 1_000;
        let (_dir, mut tree) = new_tree();
        tree.add_sample_people(PEOPLE as u32, 42).unwrap();
        // Ten father lines of 1000 men, where each man has up to two sons.
        let tx = tree.conn.transaction().unwrap();
        tx.execute("UPDATE person SET sex = 'male'", []).unwrap();
        for index in 0..PEOPLE {
            let start = index - index % LINE + 1;
            let place = index % LINE;
            tx.execute(
                "INSERT INTO family (id, partner1_id) VALUES (?1, ?1)",
                [index + 1],
            )
            .unwrap();
            if place > 0 {
                let father = start + (place - 1) / 2;
                tx.execute(
                    "INSERT INTO family_child (family_id, person_id) VALUES (?1, ?2)",
                    [father, index + 1],
                )
                .unwrap();
            }
        }
        tx.commit().unwrap();
        // Two clans for each founder.
        for line in 0..10 {
            for name in ["А", "Б"] {
                tree.create_clan(clan(&format!("{name}{line}")), Some(line * LINE + 1))
                    .unwrap();
            }
        }

        let started = std::time::Instant::now();
        let clans = tree.clans().unwrap();
        let time = started.elapsed();
        assert_eq!(clans.people.len() as i64, PEOPLE);
        assert!(clans.people.values().all(|held| held.len() == 2));
        println!("clans: {time:?}");
        assert!(time.as_secs_f64() < 1.0, "took {time:?}");
    }
}
