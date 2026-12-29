//! Who is connected to whom through the families: parents, children, partners and shared
//! families. The whole tree (spec 6.13) and the marks "Несвързан" and "Отделен клон"
//! (spec 6.3) use the same walk, so they always agree.

use super::people::main_person;
use crate::error::AppResult;
use rusqlite::Connection;
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet, VecDeque};

text_enum!(
    /// The mark of a person who is not connected to the main tree: `Unconnected` has no
    /// parent, partner, child or sibling; `SeparateBranch` has relatives, but no path to
    /// the main person.
    ConnectionMark {
        Unconnected = "unconnected",
        SeparateBranch = "separateBranch",
    }
);

/// The people of a family.
#[derive(Debug, Default)]
pub(super) struct Members {
    /// One or two partners (none for siblings with unknown parents).
    pub partners: Vec<i64>,
    /// In the order they were added.
    pub children: Vec<i64>,
}

/// All families of the file, read at once and walked in memory: a big file has thousands.
pub(super) struct FamilyLinks {
    pub families: HashMap<i64, Members>,
    /// The families of a person: first those they are a child in, then their couples.
    of_person: HashMap<i64, Vec<i64>>,
}

/// Everyone reached from a person, and the families between them.
pub(super) struct Reached {
    /// The person first, then the others in the order they were reached.
    pub people: Vec<i64>,
    pub families: Vec<i64>,
}

impl FamilyLinks {
    pub fn read(conn: &Connection) -> AppResult<Self> {
        let mut families: HashMap<i64, Members> = HashMap::new();
        let mut of_person: HashMap<i64, Vec<i64>> = HashMap::new();
        let mut stmt =
            conn.prepare("SELECT family_id, person_id FROM family_child ORDER BY family_id, id")?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        for row in rows {
            let (family, child) = row?;
            families.entry(family).or_default().children.push(child);
            of_person.entry(child).or_default().push(family);
        }
        let mut stmt =
            conn.prepare("SELECT id, partner1_id, partner2_id FROM family ORDER BY id")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, Option<i64>>(2)?,
            ))
        })?;
        for row in rows {
            let (family, first, second) = row?;
            let members = families.entry(family).or_default();
            for partner in [first, second].into_iter().flatten() {
                members.partners.push(partner);
                of_person.entry(partner).or_default().push(family);
            }
        }
        Ok(Self {
            families,
            of_person,
        })
    }

    /// Everyone connected to the person, breadth first. A shared family is a path also
    /// without partners: it connects the siblings in it.
    pub fn reach(&self, person: i64) -> Reached {
        let mut seen_people = HashSet::from([person]);
        let mut seen_families = HashSet::new();
        let mut people = vec![person];
        let mut families = Vec::new();
        let mut queue = VecDeque::from([person]);
        while let Some(current) = queue.pop_front() {
            for &family in self.of_person.get(&current).into_iter().flatten() {
                if !seen_families.insert(family) {
                    continue;
                }
                families.push(family);
                let members = &self.families[&family];
                for &member in members.partners.iter().chain(&members.children) {
                    if seen_people.insert(member) {
                        people.push(member);
                        queue.push_back(member);
                    }
                }
            }
        }
        Reached { people, families }
    }
}

/// The marks of everybody who has one (spec 6.3). The main tree is the group of the main
/// person; without a main person, the largest group (of equal ones, the group with the
/// person added first).
pub(super) fn connection_marks(conn: &Connection) -> AppResult<HashMap<i64, ConnectionMark>> {
    let links = FamilyLinks::read(conn)?;
    let mut stmt = conn.prepare("SELECT id FROM person ORDER BY id")?;
    let ids = stmt
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<Vec<i64>>>()?;

    let mut grouped = HashSet::new();
    let mut groups: Vec<Vec<i64>> = Vec::new();
    for id in ids {
        if !grouped.contains(&id) {
            let group = links.reach(id).people;
            grouped.extend(group.iter().copied());
            groups.push(group);
        }
    }
    let main_group = match main_person(conn)? {
        Some(main) => groups.iter().position(|group| group.contains(&main)),
        // `min_by_key` keeps the first of equal ones.
        None => (0..groups.len()).min_by_key(|&index| Reverse(groups[index].len())),
    };

    let mut marks = HashMap::new();
    for (index, group) in groups.into_iter().enumerate() {
        if group.len() == 1 {
            marks.insert(group[0], ConnectionMark::Unconnected);
        } else if Some(index) != main_group {
            marks.extend(
                group
                    .into_iter()
                    .map(|id| (id, ConnectionMark::SeparateBranch)),
            );
        }
    }
    Ok(marks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::TreeFile;
    use crate::tree::families::{ChildRelation, NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::tests::{new_tree, person};
    use std::time::Instant;

    use ConnectionMark::{SeparateBranch, Unconnected};

    fn add(tree: &mut TreeFile, given: &str) -> i64 {
        tree.create_person(person(given, "Петров")).unwrap()
    }

    fn relate(tree: &mut TreeFile, to: i64, kind: RelativeKind, relative: i64) {
        tree.add_relative(
            to,
            NewRelative {
                kind,
                person: RelativeRef::Existing(relative),
                family_id: None,
                relation: ChildRelation::Biological,
            },
        )
        .unwrap();
    }

    /// The marks as the list shows them; the profile must show the same.
    fn marks(tree: &TreeFile, ids: &[i64]) -> Vec<Option<ConnectionMark>> {
        let people = tree.list_people().unwrap();
        ids.iter()
            .map(|&id| {
                let mark = people.iter().find(|p| p.id == id).unwrap().connection;
                assert_eq!(tree.get_person(id).unwrap().connection, mark);
                mark
            })
            .collect()
    }

    #[test]
    fn a_person_without_relatives_is_unconnected_until_a_parent_is_added() {
        let (_dir, mut tree) = new_tree();
        let ivan = add(&mut tree, "Иван");
        let georgi = add(&mut tree, "Георги");
        tree.set_main_person(Some(ivan)).unwrap();
        assert_eq!(marks(&tree, &[ivan, georgi]), [Some(Unconnected); 2]);

        relate(&mut tree, ivan, RelativeKind::Father, georgi);
        assert_eq!(marks(&tree, &[ivan, georgi]), [None; 2]);
        tree.undo().unwrap();
        assert_eq!(marks(&tree, &[ivan, georgi]), [Some(Unconnected); 2]);
        tree.redo().unwrap();
        assert_eq!(marks(&tree, &[ivan, georgi]), [None; 2]);
    }

    #[test]
    fn linking_one_of_a_separate_family_removes_the_mark_from_all() {
        let (_dir, mut tree) = new_tree();
        let main = add(&mut tree, "Аз");
        let father = add(&mut tree, "Георги");
        let mother = add(&mut tree, "Мария");
        let child = add(&mut tree, "Анна");
        tree.set_main_person(Some(main)).unwrap();
        relate(&mut tree, father, RelativeKind::Partner, mother);
        relate(&mut tree, father, RelativeKind::Child, child);
        let family = [father, mother, child];
        assert_eq!(marks(&tree, &family), [Some(SeparateBranch); 3]);

        relate(&mut tree, main, RelativeKind::Partner, child);
        assert_eq!(marks(&tree, &family), [None; 3]);
        assert_eq!(marks(&tree, &[main]), [None]);
        tree.undo().unwrap();
        assert_eq!(marks(&tree, &family), [Some(SeparateBranch); 3]);
    }

    #[test]
    fn siblings_with_unknown_parents_are_connected_to_each_other() {
        let (_dir, mut tree) = new_tree();
        let main = add(&mut tree, "Аз");
        let brother = add(&mut tree, "Петър");
        let sister = add(&mut tree, "Рада");
        tree.set_main_person(Some(main)).unwrap();
        relate(&mut tree, brother, RelativeKind::Sibling, sister);
        let partners: i64 = tree
            .conn
            .query_row(
                "SELECT count(partner1_id) + count(partner2_id) FROM family",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(partners, 0, "a family without partners");
        assert_eq!(marks(&tree, &[brother, sister]), [Some(SeparateBranch); 2]);

        relate(&mut tree, main, RelativeKind::Partner, brother);
        assert_eq!(marks(&tree, &[main, brother, sister]), [None; 3]);
        // The whole tree reaches the same people.
        let whole = tree.whole_tree(main).unwrap();
        assert!(whole.people.iter().any(|p| p.id == sister));
    }

    #[test]
    fn without_a_main_person_the_largest_group_is_the_main_tree() {
        let (_dir, mut tree) = new_tree();
        let [a, b, c, d, e] = ["А", "Б", "В", "Г", "Д"].map(|given| add(&mut tree, given));
        relate(&mut tree, a, RelativeKind::Partner, b);
        // Equal groups: the one with the person added first.
        relate(&mut tree, c, RelativeKind::Partner, d);
        assert_eq!(
            marks(&tree, &[a, b, c, d, e]),
            [
                None,
                None,
                Some(SeparateBranch),
                Some(SeparateBranch),
                Some(Unconnected)
            ]
        );
        relate(&mut tree, c, RelativeKind::Child, e);
        let larger = [Some(SeparateBranch), Some(SeparateBranch), None, None, None];
        assert_eq!(marks(&tree, &[a, b, c, d, e]), larger);

        // A main person decides, also in a smaller group; deleting them goes back.
        tree.set_main_person(Some(a)).unwrap();
        assert_eq!(
            marks(&tree, &[a, c, d, e]),
            [
                None,
                Some(SeparateBranch),
                Some(SeparateBranch),
                Some(SeparateBranch)
            ]
        );
        tree.delete_person(a).unwrap();
        assert_eq!(
            marks(&tree, &[b, c, d, e]),
            [Some(Unconnected), None, None, None]
        );
    }

    #[test]
    fn marks_ten_thousand_people_quickly_after_a_change() {
        const PEOPLE: i64 = 10_000;
        const BRANCH: i64 = 1_000;
        let (_dir, mut tree) = new_tree();
        tree.add_sample_people(PEOPLE as u32, 42).unwrap();
        // Ten branches of 1000 people: in each, everyone is a child of an earlier couple.
        let tx = tree.conn.transaction().unwrap();
        for index in 0..PEOPLE {
            let start = index - index % BRANCH + 1;
            let place = index % BRANCH;
            if place % 2 == 0 {
                tx.execute(
                    "INSERT INTO family (id, partner1_id, partner2_id) VALUES (?1, ?2, ?3)",
                    [index + 1, index + 1, index + 2],
                )
                .unwrap();
            }
            if place >= 2 {
                let family = start + (place - 2) / 4 * 2;
                tx.execute(
                    "INSERT INTO family_child (family_id, person_id) VALUES (?1, ?2)",
                    [family, index + 1],
                )
                .unwrap();
            }
        }
        tx.commit().unwrap();
        tree.set_main_person(Some(1)).unwrap();
        let marked = |tree: &TreeFile| connection_marks(&tree.conn).unwrap().len() as i64;
        assert_eq!(marked(&tree), PEOPLE - BRANCH);

        relate(&mut tree, 1, RelativeKind::Partner, BRANCH + 1);
        let started = Instant::now();
        let count = marked(&tree);
        let marks_time = started.elapsed();
        assert_eq!(count, PEOPLE - 2 * BRANCH);
        let started = Instant::now();
        let people = tree.list_people().unwrap();
        let list_time = started.elapsed();
        assert_eq!(
            people.iter().filter(|p| p.connection.is_some()).count() as i64,
            count
        );
        println!("marks: {marks_time:?}; the whole list with them: {list_time:?}");
        assert!(marks_time.as_secs_f64() < 1.0, "took {marks_time:?}");
        tree.undo().unwrap();
        assert_eq!(marked(&tree), PEOPLE - BRANCH);
    }
}
