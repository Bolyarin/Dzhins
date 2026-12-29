//! Likely duplicates (spec 7.2): people, places and sources that may be the same.

use super::TreeFile;
use super::dates::{Calendar, date_of_day};
use super::history::{Action, ChangeLabel, Edit};
use super::people::{Sex, main_name, person_exists, person_missing};
use super::places::{PlaceKind, place_title};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::Connection;
use rusqlite::types::Value;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use unicode_normalization::UnicodeNormalization;

/// The most years two births (or deaths) of the same person may be apart.
const MAX_YEARS_APART: i32 = 2;

text_enum!(
    /// What kind of records a pair of duplicates is.
    DuplicateKind {
        Person = "person",
        Place = "place",
        Source = "source",
    }
);

/// Two records that may be the same; `first` < `second`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicatePair {
    pub first: i64,
    pub second: i64,
}

fn cyrillic_to_latin(c: char) -> Option<&'static str> {
    Some(match c {
        'а' => "a",
        'б' => "b",
        'в' => "v",
        'г' => "g",
        'д' => "d",
        'е' => "e",
        'ж' => "zh",
        'з' => "z",
        'и' => "i",
        'к' => "k",
        'л' => "l",
        'м' => "m",
        'н' => "n",
        'о' => "o",
        'п' => "p",
        'р' => "r",
        'с' => "s",
        'т' => "t",
        'у' => "u",
        'ф' => "f",
        'х' => "h",
        'ц' => "ts",
        'ч' => "ch",
        'ш' => "sh",
        'щ' => "sht",
        'ъ' => "a",
        'ь' => "y",
        'ю' => "yu",
        'я' => "ya",
        'ы' => "y",
        'э' => "e",
        'ё' => "yo",
        'є' => "ye",
        'і' => "i",
        'ї' => "yi",
        'ў' => "u",
        'ђ' => "dj",
        'ј' => "y",
        'љ' => "ly",
        'њ' => "ny",
        'ћ' => "ch",
        'џ' => "dzh",
        'ѣ' => "e",
        'ѫ' => "a",
        'č' | 'ć' => "ch",
        'š' => "sh",
        'ž' => "zh",
        'đ' => "dj",
        _ => return None,
    })
}

/// The form names are compared in: the search key of `src/lib/search.ts` (lower case,
/// no accents, Cyrillic in Latin letters, spelling variants folded together), with
/// anything but letters and digits as single spaces.
pub fn name_key(text: &str) -> String {
    let mut latin = String::with_capacity(text.len());
    // Carons first: NFD would take them off and leave "c" for "č".
    for c in text.to_lowercase().chars() {
        match c {
            'č' | 'ć' | 'š' | 'ž' | 'đ' => latin.push_str(cyrillic_to_latin(c).unwrap_or("")),
            _ => latin.push(c),
        }
    }
    let plain: String = latin
        .nfd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .collect();
    let mut key = String::with_capacity(plain.len());
    for c in plain.chars() {
        match cyrillic_to_latin(c) {
            Some(letters) => key.push_str(letters),
            None if c.is_alphanumeric() => key.push(c),
            None => key.push(' '),
        }
    }
    let folded = key
        .replace("kh", "h")
        .replace("ph", "f")
        .replace('w', "v")
        .replace('x', "ks")
        .replace('q', "k")
        .replace("tz", "ts");
    // "c" not before "h" is "ts"; "j" and "y" are "i"; "ii…" is "i".
    let chars: Vec<char> = folded.chars().collect();
    let mut out = String::with_capacity(chars.len());
    for (index, &c) in chars.iter().enumerate() {
        match c {
            'c' if chars.get(index + 1) != Some(&'h') => out.push_str("ts"),
            'j' | 'y' | 'i' => {
                if !out.ends_with('i') {
                    out.push('i');
                }
            }
            _ => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The pairs marked "not duplicates" of a kind.
fn not_duplicates(conn: &Connection, kind: DuplicateKind) -> AppResult<HashSet<(i64, i64)>> {
    Ok(conn
        .prepare_cached("SELECT first_id, second_id FROM not_duplicate WHERE kind = ?1")?
        .query_map([kind.as_str()], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?)
}

/// Every pair of ids in each group, once, without the excluded ones, in group order.
fn pairs_in(
    groups: impl IntoIterator<Item = Vec<i64>>,
    excluded: &HashSet<(i64, i64)>,
    mut fits: impl FnMut(i64, i64) -> AppResult<bool>,
) -> AppResult<Vec<DuplicatePair>> {
    let mut seen = HashSet::new();
    let mut pairs = Vec::new();
    for mut group in groups {
        group.sort_unstable();
        group.dedup();
        for (index, &first) in group.iter().enumerate() {
            for &second in &group[index + 1..] {
                if excluded.contains(&(first, second)) || !seen.insert((first, second)) {
                    continue;
                }
                if fits(first, second)? {
                    pairs.push(DuplicatePair { first, second });
                }
            }
        }
    }
    Ok(pairs)
}

/// What the people check compares.
struct PersonKeys {
    sex: Sex,
    patronymic: String,
    born: Option<i32>,
    died: Option<i32>,
}

fn people_pairs(
    conn: &Connection,
    excluded: &HashSet<(i64, i64)>,
) -> AppResult<Vec<DuplicatePair>> {
    let mut years: HashMap<(i64, String), i32> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT person_id, kind, min(date_sort) FROM event
         WHERE kind IN ('birth', 'death') AND date_sort IS NOT NULL AND person_id IS NOT NULL
         GROUP BY person_id, kind",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    for row in rows {
        let (person, kind, day) = row?;
        years.insert((person, kind), date_of_day(Calendar::Gregorian, day).0);
    }

    // People by first name and surname (or birth surname).
    let mut groups: BTreeMap<(String, String), Vec<i64>> = BTreeMap::new();
    let mut people: HashMap<i64, PersonKeys> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT person.id, person.sex, given, patronymic, surname, birth_surname
         FROM person JOIN person_name ON person_name.person_id = person.id
         WHERE person_name.kind = 'main'",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, String>(5)?,
        ))
    })?;
    for row in rows {
        let (id, sex, given, patronymic, surname, birth_surname) = row?;
        let given = name_key(&given);
        if given.is_empty() {
            continue;
        }
        for surname in [surname, birth_surname] {
            let surname = name_key(&surname);
            if !surname.is_empty() {
                groups.entry((given.clone(), surname)).or_default().push(id);
            }
        }
        people.insert(
            id,
            PersonKeys {
                sex: Sex::parse(&sex)?,
                patronymic: name_key(&patronymic),
                born: years.get(&(id, "birth".to_string())).copied(),
                died: years.get(&(id, "death".to_string())).copied(),
            },
        );
    }

    let mut partners: HashSet<(i64, i64)> = HashSet::new();
    let mut stmt = conn.prepare(
        "SELECT partner1_id, partner2_id FROM family
         WHERE partner1_id IS NOT NULL AND partner2_id IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))?;
    for row in rows {
        let (a, b) = row?;
        partners.insert((a.min(b), a.max(b)));
    }

    let groups: Vec<Vec<i64>> = groups.into_values().collect();
    let related = related_in_groups(conn, &groups)?;
    let close = |a: Option<i32>, b: Option<i32>| match (a, b) {
        (Some(a), Some(b)) => (a - b).abs() <= MAX_YEARS_APART,
        _ => true,
    };
    pairs_in(groups, excluded, |first, second| {
        let (Some(a), Some(b)) = (people.get(&first), people.get(&second)) else {
            return Ok(false);
        };
        let sexes = a.sex == b.sex || a.sex == Sex::Unknown || b.sex == Sex::Unknown;
        let patronymics =
            a.patronymic == b.patronymic || a.patronymic.is_empty() || b.patronymic.is_empty();
        if !sexes
            || !patronymics
            || !close(a.born, b.born)
            || !close(a.died, b.died)
            || partners.contains(&(first, second))
        {
            return Ok(false);
        }
        Ok(!related.contains(&(first, second)))
    })
}

/// The pairs of one group where one is an ancestor of the other. Everyone's ancestors
/// are walked once, in memory, so that many people with one name stay fast.
fn related_in_groups(conn: &Connection, groups: &[Vec<i64>]) -> AppResult<HashSet<(i64, i64)>> {
    let mut parents: HashMap<i64, Vec<i64>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT family_child.person_id, family.partner1_id, family.partner2_id
         FROM family_child JOIN family ON family.id = family_child.family_id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, Option<i64>>(1)?,
            row.get::<_, Option<i64>>(2)?,
        ))
    })?;
    for row in rows {
        let (child, first, second) = row?;
        parents
            .entry(child)
            .or_default()
            .extend([first, second].into_iter().flatten());
    }

    let mut groups_of: HashMap<i64, Vec<usize>> = HashMap::new();
    for (index, group) in groups.iter().enumerate() {
        if group.len() > 1 {
            for &id in group {
                groups_of.entry(id).or_default().push(index);
            }
        }
    }
    let mut related = HashSet::new();
    let mut seen = HashSet::new();
    for (&person, own) in &groups_of {
        seen.clear();
        let mut stack: Vec<i64> = parents.get(&person).cloned().unwrap_or_default();
        while let Some(ancestor) = stack.pop() {
            if !seen.insert(ancestor) {
                continue;
            }
            if groups_of
                .get(&ancestor)
                .is_some_and(|theirs| theirs.iter().any(|group| own.contains(group)))
            {
                related.insert((person.min(ancestor), person.max(ancestor)));
            }
            if let Some(more) = parents.get(&ancestor) {
                stack.extend(more);
            }
        }
    }
    Ok(related)
}

fn places_pairs(
    conn: &Connection,
    excluded: &HashSet<(i64, i64)>,
) -> AppResult<Vec<DuplicatePair>> {
    let mut groups: BTreeMap<String, Vec<i64>> = BTreeMap::new();
    let mut places: HashMap<i64, (Option<i64>, PlaceKind)> = HashMap::new();
    let mut stmt = conn.prepare("SELECT id, parent_id, kind, name FROM place")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, Option<i64>>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    for row in rows {
        let (id, parent, kind, name) = row?;
        let key = name_key(&name);
        if !key.is_empty() {
            groups.entry(key).or_default().push(id);
        }
        places.insert(id, (parent, PlaceKind::parse(&kind)?));
    }
    // Whether `inner` lies in `outer`.
    let inside = |inner: i64, outer: i64| {
        let mut current = places.get(&inner).and_then(|place| place.0);
        let mut steps = 0;
        while let Some(id) = current {
            if id == outer {
                return true;
            }
            current = places.get(&id).and_then(|place| place.0);
            steps += 1;
            if steps > places.len() {
                break;
            }
        }
        false
    };
    pairs_in(groups.into_values(), excluded, |first, second| {
        let (Some(&(parent_a, kind_a)), Some(&(parent_b, kind_b))) =
            (places.get(&first), places.get(&second))
        else {
            return Ok(false);
        };
        let kinds = kind_a == kind_b || kind_a == PlaceKind::Other || kind_b == PlaceKind::Other;
        let parents = parent_a == parent_b || parent_a.is_none() || parent_b.is_none();
        Ok(kinds && parents && !inside(first, second) && !inside(second, first))
    })
}

fn sources_pairs(
    conn: &Connection,
    excluded: &HashSet<(i64, i64)>,
) -> AppResult<Vec<DuplicatePair>> {
    let mut groups: BTreeMap<String, Vec<i64>> = BTreeMap::new();
    let mut authors: HashMap<i64, String> = HashMap::new();
    let mut stmt = conn.prepare("SELECT id, title, author FROM source")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;
    for row in rows {
        let (id, title, author) = row?;
        let key = name_key(&title);
        if !key.is_empty() {
            groups.entry(key).or_default().push(id);
        }
        authors.insert(id, name_key(&author));
    }
    pairs_in(groups.into_values(), excluded, |first, second| {
        let a = authors.get(&first).map_or("", String::as_str);
        let b = authors.get(&second).map_or("", String::as_str);
        Ok(a == b || a.is_empty() || b.is_empty())
    })
}

/// Whether a record of the kind exists.
pub(super) fn record_exists(conn: &Connection, kind: DuplicateKind, id: i64) -> AppResult<bool> {
    let table = match kind {
        DuplicateKind::Person => return person_exists(conn, id),
        DuplicateKind::Place => "place",
        DuplicateKind::Source => "source",
    };
    Ok(conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?1)"),
        [id],
        |row| row.get(0),
    )?)
}

pub(super) fn record_missing(kind: DuplicateKind, id: i64) -> AppError {
    match kind {
        DuplicateKind::Person => person_missing(id),
        _ => AppError::new(
            ErrorCode::RecordNotFound,
            format!("{} {id} does not exist", kind.as_str()),
        ),
    }
}

/// The name or title of a record, for the history.
pub(super) fn record_subject(conn: &Connection, kind: DuplicateKind, id: i64) -> AppResult<String> {
    match kind {
        DuplicateKind::Person => Ok(main_name(conn, id)?.short()),
        DuplicateKind::Place => place_title(conn, id),
        DuplicateKind::Source => Ok(conn.query_row(
            "SELECT title FROM source WHERE id = ?1",
            [id],
            |row| row.get(0),
        )?),
    }
}

/// Forgets the "not duplicates" marks of a record that goes away, or of a new one: older
/// versions left the marks of deleted records in the tree, and ids are used again.
pub(super) fn forget_not_duplicates(
    edit: &mut Edit<'_>,
    kind: DuplicateKind,
    id: i64,
) -> AppResult<()> {
    let ids: Vec<i64> = edit
        .conn()
        .prepare_cached(
            "SELECT id FROM not_duplicate WHERE kind = ?1 AND (first_id = ?2 OR second_id = ?2)
             ORDER BY id",
        )?
        .query_map((kind.as_str(), id), |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids {
        edit.delete("not_duplicate", id)?;
    }
    Ok(())
}

/// Forgets the marks older versions left for deleted records with ids above `last`, the
/// highest one in use: the next records of the kind get these ids.
pub(super) fn forget_marks_above(
    edit: &mut Edit<'_>,
    kind: DuplicateKind,
    last: i64,
) -> AppResult<()> {
    // The first id of a pair is the lower one.
    let ids: Vec<i64> = edit
        .conn()
        .prepare("SELECT id FROM not_duplicate WHERE kind = ?1 AND second_id > ?2 ORDER BY id")?
        .query_map((kind.as_str(), last), |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids {
        edit.delete("not_duplicate", id)?;
    }
    Ok(())
}

impl TreeFile {
    /// The likely duplicates of a kind (spec 7.2), without those marked "not duplicates".
    pub fn duplicates(&self, kind: DuplicateKind) -> AppResult<Vec<DuplicatePair>> {
        let excluded = not_duplicates(&self.conn, kind)?;
        match kind {
            DuplicateKind::Person => people_pairs(&self.conn, &excluded),
            DuplicateKind::Place => places_pairs(&self.conn, &excluded),
            DuplicateKind::Source => sources_pairs(&self.conn, &excluded),
        }
    }

    /// Marks two records "not duplicates": they are no longer offered.
    pub fn mark_not_duplicates(&mut self, kind: DuplicateKind, a: i64, b: i64) -> AppResult<()> {
        if a == b {
            return Err(AppError::new(ErrorCode::InvalidInput, "the same record"));
        }
        for id in [a, b] {
            if !record_exists(&self.conn, kind, id)? {
                return Err(record_missing(kind, id));
            }
        }
        let (first, second) = (a.min(b), a.max(b));
        if not_duplicates(&self.conn, kind)?.contains(&(first, second)) {
            return Ok(());
        }
        let subject = record_subject(&self.conn, kind, first)?;
        self.edit(ChangeLabel::new(Action::NotDuplicates, subject), |edit| {
            edit.insert(
                "not_duplicate",
                &[
                    ("kind", Value::from(kind)),
                    ("first_id", first.into()),
                    ("second_id", second.into()),
                ],
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, year};
    use crate::tree::events::{EventData, EventKind, PlaceRef};
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};
    use crate::tree::places::tests::place;
    use crate::tree::sources::{CitationData, NamedRef, SourceData};

    fn born(mut data: PersonData, sex: Sex, in_year: Option<i32>) -> PersonData {
        data.sex = sex;
        data.events = in_year
            .map(|in_year| EventData {
                date: Some(date(DateKind::Plain, year(in_year))),
                ..EventData::new(EventKind::Birth)
            })
            .into_iter()
            .collect();
        data
    }

    fn pairs(tree: &TreeFile, kind: DuplicateKind) -> Vec<(i64, i64)> {
        tree.duplicates(kind)
            .unwrap()
            .iter()
            .map(|pair| (pair.first, pair.second))
            .collect()
    }

    #[test]
    fn names_compare_across_alphabets_and_spellings() {
        for (a, b) in [
            ("Иван Петров", "Ivan Petrov"),
            ("Цветков", "Tsvetkov"),
            ("Цветков", "Cvetkov"),
            ("Стоянов", "Stoianov"),
            ("Стоянов", "Stojanov"),
            ("Мария", "Mariya"),
            ("Христо", "Khristo"),
            ("Йордан", "Jordan"),
            ("Регистър,  с. Баня", "регистър с баня"),
        ] {
            assert_eq!(name_key(a), name_key(b), "{a} / {b}");
        }
        assert_ne!(name_key("Иван"), name_key("Иванка"));
    }

    #[test]
    fn people_with_the_same_name_and_close_years_are_offered() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree
            .create_person(born(person("Иван", "Петров"), Sex::Male, Some(1890)))
            .unwrap();
        let latin = tree
            .create_person(born(person("Ivan", "Petrov"), Sex::Unknown, Some(1891)))
            .unwrap();
        // Too many years apart, a woman, or another patronymic: not the same.
        tree.create_person(born(person("Иван", "Петров"), Sex::Male, Some(1950)))
            .unwrap();
        tree.create_person(born(person("Иван", "Петров"), Sex::Female, None))
            .unwrap();
        let mut georgiev = person("Иван", "Петров");
        georgiev.name.patronymic = "Георгиев".into();
        let mut stoyanov = georgiev.clone();
        stoyanov.name.patronymic = "Стоянов".into();
        let georgiev = tree
            .create_person(born(georgiev, Sex::Male, Some(1890)))
            .unwrap();
        tree.create_person(born(stoyanov, Sex::Male, Some(1890)))
            .unwrap();
        // A married woman with her birth surname.
        let maria = tree
            .create_person(born(person("Мария", "Иванова"), Sex::Female, None))
            .unwrap();
        let mut married = person("Мария", "Петрова");
        married.name.birth_surname = "Иванова".into();
        let married = tree
            .create_person(born(married, Sex::Female, None))
            .unwrap();

        // No patronymic fits any; an unknown sex fits a woman too (but not a man and a
        // woman).
        let (woman, stoyanov) = (latin + 2, georgiev + 1);
        assert_eq!(
            pairs(&tree, DuplicateKind::Person),
            vec![
                (ivan, latin),
                (ivan, georgiev),
                (ivan, stoyanov),
                (latin, woman),
                (latin, georgiev),
                (latin, stoyanov),
                (maria, married)
            ]
        );

        tree.mark_not_duplicates(DuplicateKind::Person, latin, ivan)
            .unwrap();
        assert!(!pairs(&tree, DuplicateKind::Person).contains(&(ivan, latin)));
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::NotDuplicates, "Иван Петров"))
        );
        tree.undo().unwrap();
        assert!(pairs(&tree, DuplicateKind::Person).contains(&(ivan, latin)));
        assert_eq!(
            tree.mark_not_duplicates(DuplicateKind::Person, ivan, ivan)
                .unwrap_err()
                .code,
            ErrorCode::InvalidInput
        );
    }

    const KINDS: [DuplicateKind; 3] = [
        DuplicateKind::Person,
        DuplicateKind::Place,
        DuplicateKind::Source,
    ];

    fn create_alike(tree: &mut TreeFile, kind: DuplicateKind) -> i64 {
        match kind {
            DuplicateKind::Person => tree.create_person(person("Иван", "Петров")),
            DuplicateKind::Place => tree.create_place(place("Баня", PlaceKind::Village, None)),
            DuplicateKind::Source => tree.create_source(SourceData {
                title: "Регистър".into(),
                author: String::new(),
                publication: String::new(),
                repository: None,
                note: String::new(),
            }),
        }
        .unwrap()
    }

    fn marks(tree: &TreeFile, kind: DuplicateKind) -> Vec<(i64, i64)> {
        let mut marks: Vec<_> = not_duplicates(&tree.conn, kind)
            .unwrap()
            .into_iter()
            .collect();
        marks.sort_unstable();
        marks
    }

    #[test]
    fn marks_go_with_the_deleted_record() {
        for kind in KINDS {
            let (_dir, mut tree) = new_tree();
            for _ in 0..3 {
                create_alike(&mut tree, kind);
            }
            for (a, b) in [(1, 2), (1, 3), (2, 3)] {
                tree.mark_not_duplicates(kind, a, b).unwrap();
            }
            match kind {
                DuplicateKind::Person => tree.delete_person(3),
                DuplicateKind::Place => tree.delete_place(3),
                DuplicateKind::Source => tree.delete_source(3),
            }
            .unwrap();
            assert_eq!(marks(&tree, kind), [(1, 2)], "{kind:?}");
            tree.undo().unwrap();
            assert_eq!(marks(&tree, kind), [(1, 2), (1, 3), (2, 3)], "{kind:?}");
            tree.redo().unwrap();
            assert_eq!(marks(&tree, kind), [(1, 2)], "{kind:?}");
        }
    }

    #[test]
    fn new_records_do_not_inherit_old_marks() {
        for kind in KINDS {
            let (_dir, mut tree) = new_tree();
            create_alike(&mut tree, kind);
            // Left by an older version when the record 2 was deleted.
            tree.conn
                .execute(
                    "INSERT INTO not_duplicate (kind, first_id, second_id) VALUES (?1, 1, 2)",
                    [kind.as_str()],
                )
                .unwrap();
            assert_eq!(create_alike(&mut tree, kind), 2);
            assert_eq!(marks(&tree, kind), [], "{kind:?}");
            assert_eq!(pairs(&tree, kind), [(1, 2)], "{kind:?}");
            tree.undo().unwrap();
            assert_eq!(marks(&tree, kind), [(1, 2)], "{kind:?}");
            tree.redo().unwrap();
            assert_eq!(pairs(&tree, kind), [(1, 2)], "{kind:?}");
        }
    }

    #[test]
    fn typed_places_and_sources_do_not_inherit_old_marks() {
        let (_dir, mut tree) = new_tree();
        tree.conn
            .execute_batch(
                "INSERT INTO not_duplicate (kind, first_id, second_id)
                     VALUES ('place', 1, 2), ('source', 1, 2);",
            )
            .unwrap();
        let mut data = person("Иван", "Петров");
        data.events = vec![EventData {
            place: Some(PlaceRef::New("с. Баня, обл. Пловдив".into())),
            ..EventData::new(EventKind::Birth)
        }];
        data.citations = vec![CitationData {
            source: NamedRef::New("Регистър".into()),
            id: None,
            page: String::new(),
            date: None,
            reliability: None,
            note: String::new(),
        }];
        tree.create_person(data).unwrap();
        assert_eq!(marks(&tree, DuplicateKind::Place), []);
        assert_eq!(marks(&tree, DuplicateKind::Source), []);
    }

    #[test]
    fn partners_and_ancestors_are_not_offered() {
        let (_dir, mut tree) = new_tree();
        let a = tree.create_person(person("Иван", "Петров")).unwrap();
        let b = tree.create_person(person("Иван", "Петров")).unwrap();
        let c = tree.create_person(person("Иван", "Петров")).unwrap();
        let d = tree.create_person(person("Иван", "Петров")).unwrap();
        tree.conn
            .execute_batch(&format!(
                "INSERT INTO family (id, partner1_id, partner2_id) VALUES (1, {a}, {b});
                 INSERT INTO family (id, partner1_id) VALUES (2, {c});
                 INSERT INTO family_child (family_id, person_id) VALUES (2, {a}), (1, {d});"
            ))
            .unwrap();
        // Only b and c: a is b's partner and c's son, d is their son and c's grandson.
        assert_eq!(pairs(&tree, DuplicateKind::Person), vec![(b, c)]);
    }

    #[test]
    fn places_and_sources_with_the_same_name_are_offered() {
        let (_dir, mut tree) = new_tree();
        let plovdiv = tree
            .create_place(place("Пловдив", PlaceKind::Province, None))
            .unwrap();
        let karlovo = tree
            .create_place(place("Карлово", PlaceKind::Municipality, None))
            .unwrap();
        let banya = tree
            .create_place(place("Баня", PlaceKind::Village, Some(plovdiv)))
            .unwrap();
        let latin = tree
            .create_place(place("Banya", PlaceKind::Other, None))
            .unwrap();
        tree.create_place(place("Баня", PlaceKind::Village, Some(karlovo)))
            .unwrap();
        tree.create_place(place("Баня", PlaceKind::Town, Some(plovdiv)))
            .unwrap();
        assert!(pairs(&tree, DuplicateKind::Place).contains(&(banya, latin)));
        assert!(
            pairs(&tree, DuplicateKind::Place)
                .iter()
                .all(|&(a, b)| a == latin || b == latin),
            "another parent or another kind"
        );

        let source = |title: &str, author: &str| SourceData {
            title: title.into(),
            author: author.into(),
            publication: String::new(),
            repository: None,
            note: String::new(),
        };
        let register = tree
            .create_source(source("Регистър на ражданията", "Община Баня"))
            .unwrap();
        let copy = tree
            .create_source(source("регистър на ражданията", ""))
            .unwrap();
        tree.create_source(source("Регистър на ражданията", "Друга община"))
            .unwrap();
        assert_eq!(
            pairs(&tree, DuplicateKind::Source),
            vec![(register, copy), (copy, register + 2)]
        );
    }
}
