//! The relationship calculator (spec 7.3): how two people are connected. This finds the
//! path; the words for it are chosen in the interface (`src/features/relationship`).

use super::TreeFile;
use super::families::{FamilyKind, PersonBrief, person_brief};
use super::people::{person_exists, person_missing};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};

text_enum!(
    /// One step of a path, from one person to the next: the next one is a parent, a
    /// child, a brother or sister (one or both parents in common) or a partner.
    StepKind {
        Parent = "parent",
        Child = "child",
        Sibling = "sibling",
        Partner = "partner",
    }
);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelationStep {
    pub kind: StepKind,
    /// A sibling with only one parent in common, while both have two known parents.
    pub half: bool,
    /// For a sibling: the parents they have in common.
    pub via: Vec<PersonBrief>,
    /// For a partner: the kind of the couple.
    pub couple: Option<FamilyKind>,
}

/// From the first person to the second: `people` has one more entry than `steps`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelationPath {
    pub people: Vec<PersonBrief>,
    pub steps: Vec<RelationStep>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Relationship {
    /// Through the closest common ancestor.
    pub blood: Option<RelationPath>,
    /// The shortest path with couples in it, when there is no blood relation or this
    /// one is shorter.
    pub marriage: Option<RelationPath>,
}

/// Parents, children and partners of everyone, in memory.
#[derive(Default)]
struct Graph {
    /// Born or adopted (or unknown); step and foster parents are partners of a parent.
    parents: HashMap<i64, Vec<i64>>,
    children: HashMap<i64, Vec<i64>>,
    partners: HashMap<i64, Vec<(i64, FamilyKind)>>,
    /// The families with no partners each child is in (siblings with unknown parents),
    /// and their children.
    unknown: HashMap<i64, Vec<i64>>,
    unknown_children: HashMap<i64, Vec<i64>>,
}

/// A step as the graph knows it, before the people are looked up.
struct RawStep {
    kind: StepKind,
    to: i64,
    couple: Option<FamilyKind>,
}

impl Graph {
    fn load(conn: &Connection) -> AppResult<Self> {
        let mut graph = Self::default();
        let mut stmt = conn.prepare(
            "SELECT family_child.person_id, family_child.relation1, family_child.relation2,
                    family.partner1_id, family.partner2_id, family.id
             FROM family_child JOIN family ON family.id = family_child.family_id
             ORDER BY family_child.id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, Option<i64>>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?;
        for row in rows {
            let (child, relation1, relation2, partner1, partner2, family) = row?;
            if partner1.is_none() && partner2.is_none() {
                graph.unknown.entry(child).or_default().push(family);
                graph
                    .unknown_children
                    .entry(family)
                    .or_default()
                    .push(child);
            }
            for (relation, parent) in [(relation1, partner1), (relation2, partner2)] {
                let counts = matches!(relation.as_str(), "biological" | "adopted" | "unknown");
                if let (true, Some(parent)) = (counts, parent) {
                    let parents = graph.parents.entry(child).or_default();
                    if !parents.contains(&parent) {
                        parents.push(parent);
                        graph.children.entry(parent).or_default().push(child);
                    }
                }
            }
        }
        let mut stmt = conn.prepare(
            "SELECT kind, partner1_id, partner2_id FROM family
             WHERE partner1_id IS NOT NULL AND partner2_id IS NOT NULL ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (kind, a, b) = row?;
            let kind = FamilyKind::parse(&kind)?;
            if a != b {
                graph.partners.entry(a).or_default().push((b, kind));
                graph.partners.entry(b).or_default().push((a, kind));
            }
        }
        Ok(graph)
    }

    fn parents_of(&self, person: i64) -> &[i64] {
        self.parents.get(&person).map_or(&[], Vec::as_slice)
    }

    fn children_of(&self, person: i64) -> &[i64] {
        self.children.get(&person).map_or(&[], Vec::as_slice)
    }

    fn unknown_of(&self, person: i64) -> &[i64] {
        self.unknown.get(&person).map_or(&[], Vec::as_slice)
    }

    /// Both are children of one family with no partners.
    fn unknown_parents_in_common(&self, a: i64, b: i64) -> bool {
        let theirs = self.unknown_of(b);
        self.unknown_of(a)
            .iter()
            .any(|family| theirs.contains(family))
    }

    /// Everyone with a parent, or a family with no partners, in common with `person`.
    fn siblings_of(&self, person: i64) -> Vec<i64> {
        let mut siblings = Vec::new();
        let by_parent = self.parents_of(person).iter().map(|&p| self.children_of(p));
        let by_family = self
            .unknown_of(person)
            .iter()
            .map(|family| self.unknown_children[family].as_slice());
        for &child in by_parent.chain(by_family).flatten() {
            if child != person && !siblings.contains(&child) {
                siblings.push(child);
            }
        }
        siblings
    }

    /// The parents two siblings have in common.
    fn common_parents(&self, a: i64, b: i64) -> Vec<i64> {
        let theirs = self.parents_of(b);
        self.parents_of(a)
            .iter()
            .copied()
            .filter(|parent| theirs.contains(parent))
            .collect()
    }

    fn half_siblings(&self, a: i64, b: i64) -> bool {
        !self.unknown_parents_in_common(a, b)
            && self.common_parents(a, b).len() == 1
            && self.parents_of(a).len() == 2
            && self.parents_of(b).len() == 2
    }

    /// Every ancestor of `person` (and `person`), with how many generations up and the
    /// child it was reached from. A family with no partners counts as one ancestor of its
    /// children, under the negated family id; it is not a person and never a step.
    fn ancestors(&self, person: i64) -> HashMap<i64, (usize, Option<i64>)> {
        let mut found = HashMap::from([(person, (0, None))]);
        let mut queue = VecDeque::from([person]);
        while let Some(current) = queue.pop_front() {
            let depth = found[&current].0;
            let unknown = self.unknown_of(current).iter().map(|&family| -family);
            for parent in self.parents_of(current).iter().copied().chain(unknown) {
                found.entry(parent).or_insert_with(|| {
                    queue.push_back(parent);
                    (depth + 1, Some(current))
                });
            }
        }
        found
    }

    /// The path through the closest common ancestor: up, across to a brother or sister
    /// and down. The fewest generations win, then the most even, then a known ancestor.
    fn blood_path(&self, a: i64, b: i64) -> Option<Vec<RawStep>> {
        let from_a = self.ancestors(a);
        let from_b = self.ancestors(b);
        let (_, _, _, top) = from_a
            .iter()
            .filter_map(|(&id, &(up, _))| {
                from_b
                    .get(&id)
                    .map(|&(down, _)| (up + down, up.abs_diff(down), id < 0, id))
            })
            .min()?;
        // The line from `top` down to a person: [top, …, person].
        let line = |found: &HashMap<i64, (usize, Option<i64>)>| {
            let mut line = vec![top];
            while let Some(&(_, Some(child))) = found.get(line.last().expect("not empty")) {
                line.push(child);
            }
            line
        };
        let up_line = line(&from_a);
        let down_line = line(&from_b);
        let mut steps = Vec::new();
        let step = |kind, to| RawStep {
            kind,
            to,
            couple: None,
        };
        if up_line.len() == 1 {
            steps.extend(down_line[1..].iter().map(|&to| step(StepKind::Child, to)));
        } else if down_line.len() == 1 {
            steps.extend(
                up_line[..up_line.len() - 1]
                    .iter()
                    .rev()
                    .map(|&to| step(StepKind::Parent, to)),
            );
        } else {
            // Up to the child of `top` on a's side, across to the one on b's side, down.
            let below = &up_line[1..up_line.len() - 1];
            steps.extend(below.iter().rev().map(|&to| step(StepKind::Parent, to)));
            steps.push(step(StepKind::Sibling, down_line[1]));
            steps.extend(down_line[2..].iter().map(|&to| step(StepKind::Child, to)));
        }
        Some(steps)
    }

    /// The shortest path with any steps. Partners and parents are tried first, so that a
    /// stepfather is "mother's partner" rather than "half-brother's father".
    fn shortest_path(&self, a: i64, b: i64) -> Option<Vec<RawStep>> {
        let mut came_from: HashMap<i64, (i64, StepKind, Option<FamilyKind>)> = HashMap::new();
        let mut queue = VecDeque::from([a]);
        while let Some(current) = queue.pop_front() {
            if current == b {
                break;
            }
            let mut next: Vec<(i64, StepKind, Option<FamilyKind>)> = Vec::new();
            if let Some(partners) = self.partners.get(&current) {
                next.extend(
                    partners
                        .iter()
                        .map(|&(to, kind)| (to, StepKind::Partner, Some(kind))),
                );
            }
            next.extend(
                self.parents_of(current)
                    .iter()
                    .map(|&to| (to, StepKind::Parent, None)),
            );
            next.extend(
                self.children_of(current)
                    .iter()
                    .map(|&to| (to, StepKind::Child, None)),
            );
            next.extend(
                self.siblings_of(current)
                    .into_iter()
                    .map(|to| (to, StepKind::Sibling, None)),
            );
            for (to, kind, couple) in next {
                if to != a && !came_from.contains_key(&to) {
                    came_from.insert(to, (current, kind, couple));
                    queue.push_back(to);
                }
            }
        }
        let mut steps = Vec::new();
        let mut current = b;
        while current != a {
            let &(previous, kind, couple) = came_from.get(&current)?;
            steps.push(RawStep {
                kind,
                to: current,
                couple,
            });
            current = previous;
        }
        steps.reverse();
        Some(steps)
    }
}

fn with_people(
    conn: &Connection,
    graph: &Graph,
    from: i64,
    steps: Vec<RawStep>,
) -> AppResult<RelationPath> {
    let mut people = vec![person_brief(conn, from)?];
    let mut previous = from;
    let mut full = Vec::new();
    for step in steps {
        let (half, via) = if step.kind == StepKind::Sibling {
            let via = graph
                .common_parents(previous, step.to)
                .into_iter()
                .map(|id| person_brief(conn, id))
                .collect::<AppResult<_>>()?;
            (graph.half_siblings(previous, step.to), via)
        } else {
            (false, Vec::new())
        };
        full.push(RelationStep {
            kind: step.kind,
            half,
            via,
            couple: step.couple,
        });
        people.push(person_brief(conn, step.to)?);
        previous = step.to;
    }
    Ok(RelationPath {
        people,
        steps: full,
    })
}

impl TreeFile {
    /// How `b` is related to `a` (spec 7.3).
    pub fn relationship(&self, a: i64, b: i64) -> AppResult<Relationship> {
        for id in [a, b] {
            if !person_exists(&self.conn, id)? {
                return Err(person_missing(id));
            }
        }
        if a == b {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "a person is not related to themselves",
            ));
        }
        let graph = Graph::load(&self.conn)?;
        let blood = graph.blood_path(a, b);
        let shortest = graph.shortest_path(a, b);
        // The shortest path is worth showing only when it is not blood.
        let marriage = match (&blood, shortest) {
            (_, None) => None,
            (None, Some(path)) => Some(path),
            (Some(blood), Some(path)) => (path.len() < blood.len()).then_some(path),
        };
        Ok(Relationship {
            blood: blood
                .map(|steps| with_people(&self.conn, &graph, a, steps))
                .transpose()?,
            marriage: marriage
                .map(|steps| with_people(&self.conn, &graph, a, steps))
                .transpose()?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::people::Sex;
    use crate::tree::people::tests::{new_tree, person};

    struct Family {
        tree: TreeFile,
        _dir: tempfile::TempDir,
        ids: HashMap<&'static str, i64>,
    }

    impl Family {
        fn id(&self, name: &str) -> i64 {
            self.ids[name]
        }

        fn kinds(&self, path: &RelationPath) -> Vec<(StepKind, String)> {
            path.steps
                .iter()
                .zip(&path.people[1..])
                .map(|(step, person)| (step.kind, person.name.given.clone()))
                .collect()
        }

        fn between(&self, a: &str, b: &str) -> Relationship {
            self.tree.relationship(self.id(a), self.id(b)).unwrap()
        }
    }

    /// Никола and Мария have Петър, Георги and Елена. Петър has Иван and Стоян with Анна
    /// and Калина with Ваня; Анна later lives with Христо, Иван's stepfather. Георги and
    /// Райна have Тодор, Елена and Димитър have Вера, and the cousins Тодор and Вера
    /// married. Иван married Цвета. Самуил is not related to anyone.
    fn family() -> Family {
        let (dir, mut tree) = new_tree();
        let mut ids = HashMap::new();
        for (given, sex) in [
            ("Никола", Sex::Male),
            ("Мария", Sex::Female),
            ("Петър", Sex::Male),
            ("Георги", Sex::Male),
            ("Елена", Sex::Female),
            ("Анна", Sex::Female),
            ("Ваня", Sex::Female),
            ("Христо", Sex::Male),
            ("Райна", Sex::Female),
            ("Димитър", Sex::Male),
            ("Иван", Sex::Male),
            ("Стоян", Sex::Male),
            ("Калина", Sex::Female),
            ("Тодор", Sex::Male),
            ("Вера", Sex::Female),
            ("Цвета", Sex::Female),
            ("Самуил", Sex::Male),
        ] {
            let mut data = person(given, "");
            data.sex = sex;
            ids.insert(given, tree.create_person(data).unwrap());
        }
        let couple = |id: i64, kind: &str, a: &str, b: &str| {
            format!(
                "INSERT INTO family (id, kind, partner1_id, partner2_id) VALUES ({id}, '{kind}', {}, {});",
                ids[a], ids[b]
            )
        };
        let child = |family: i64, name: &str, second: &str| {
            format!(
                "INSERT INTO family_child (family_id, person_id, relation1, relation2)
                 VALUES ({family}, {}, 'biological', '{second}');",
                ids[name]
            )
        };
        let sql = [
            couple(1, "marriage", "Никола", "Мария"),
            child(1, "Петър", "biological"),
            child(1, "Георги", "biological"),
            child(1, "Елена", "biological"),
            couple(2, "marriage", "Петър", "Анна"),
            child(2, "Иван", "biological"),
            child(2, "Стоян", "biological"),
            couple(3, "unknown", "Петър", "Ваня"),
            child(3, "Калина", "biological"),
            couple(4, "cohabitation", "Анна", "Христо"),
            child(4, "Иван", "step"),
            couple(5, "marriage", "Георги", "Райна"),
            child(5, "Тодор", "biological"),
            couple(6, "marriage", "Елена", "Димитър"),
            child(6, "Вера", "biological"),
            couple(7, "marriage", "Тодор", "Вера"),
            couple(8, "marriage", "Иван", "Цвета"),
        ]
        .concat();
        tree.conn.execute_batch(&sql).unwrap();
        Family {
            tree,
            _dir: dir,
            ids,
        }
    }

    fn named(steps: &[(StepKind, &str)]) -> Vec<(StepKind, String)> {
        steps
            .iter()
            .map(|&(kind, name)| (kind, name.to_string()))
            .collect()
    }

    #[test]
    fn blood_relatives_go_through_the_closest_common_ancestor() {
        use StepKind::*;
        let family = family();
        let found = family.between("Иван", "Никола");
        assert_eq!(
            family.kinds(found.blood.as_ref().unwrap()),
            named(&[(Parent, "Петър"), (Parent, "Никола")])
        );
        assert_eq!(found.marriage, None);

        let found = family.between("Никола", "Иван");
        assert_eq!(
            family.kinds(found.blood.as_ref().unwrap()),
            named(&[(Child, "Петър"), (Child, "Иван")])
        );

        // A cousin: up to the father, across to his brother, down to his son.
        let cousin = family.between("Иван", "Тодор").blood.unwrap();
        assert_eq!(
            family.kinds(&cousin),
            named(&[(Parent, "Петър"), (Sibling, "Георги"), (Child, "Тодор")])
        );
        let across = &cousin.steps[1];
        assert!(!across.half);
        let via: Vec<&str> = across.via.iter().map(|p| p.name.given.as_str()).collect();
        assert_eq!(via, ["Никола", "Мария"]);
        assert_eq!(cousin.people[0].name.given, "Иван");

        assert_eq!(
            family.kinds(family.between("Иван", "Георги").blood.as_ref().unwrap()),
            named(&[(Parent, "Петър"), (Sibling, "Георги")])
        );
        assert_eq!(
            family.kinds(family.between("Георги", "Стоян").blood.as_ref().unwrap()),
            named(&[(Sibling, "Петър"), (Child, "Стоян")])
        );
        let brother = family.between("Иван", "Стоян").blood.unwrap();
        assert_eq!(family.kinds(&brother), named(&[(Sibling, "Стоян")]));
        assert!(!brother.steps[0].half);
        let half = family.between("Иван", "Калина").blood.unwrap();
        assert_eq!(family.kinds(&half), named(&[(Sibling, "Калина")]));
        assert!(half.steps[0].half);
        assert_eq!(half.steps[0].via.len(), 1);
    }

    #[test]
    fn in_laws_are_found_through_couples() {
        use StepKind::*;
        let family = family();
        let wife = family.between("Иван", "Цвета");
        assert_eq!(wife.blood, None);
        let path = wife.marriage.unwrap();
        assert_eq!(family.kinds(&path), named(&[(Partner, "Цвета")]));
        assert_eq!(path.steps[0].couple, Some(FamilyKind::Marriage));

        // A step parent is not a parent: he is the mother's partner.
        let stepfather = family.between("Иван", "Христо");
        assert_eq!(stepfather.blood, None);
        assert_eq!(
            family.kinds(stepfather.marriage.as_ref().unwrap()),
            named(&[(Parent, "Анна"), (Partner, "Христо")])
        );
        assert_eq!(
            family.kinds(family.between("Иван", "Райна").marriage.as_ref().unwrap()),
            named(&[(Parent, "Петър"), (Sibling, "Георги"), (Partner, "Райна")])
        );
        assert_eq!(
            family.kinds(family.between("Цвета", "Стоян").marriage.as_ref().unwrap()),
            named(&[(Partner, "Иван"), (Sibling, "Стоян")])
        );
    }

    #[test]
    fn a_closer_marriage_is_shown_next_to_the_blood_relation() {
        use StepKind::*;
        let family = family();
        let found = family.between("Тодор", "Вера");
        assert_eq!(
            family.kinds(found.blood.as_ref().unwrap()),
            named(&[(Parent, "Георги"), (Sibling, "Елена"), (Child, "Вера")])
        );
        assert_eq!(
            family.kinds(found.marriage.as_ref().unwrap()),
            named(&[(Partner, "Вера")])
        );
    }

    /// Пробчо and Тестимир are siblings with unknown parents (family 9). Пробчо is the
    /// great-great-grandfather of Иван through his sons; Тестимир has a daughter Пробка with
    /// Тестина. Макетко shares the family and also has a known father Моделин, who has
    /// Примерко too.
    fn with_unknown_parents() -> Family {
        let mut family = family();
        for (given, sex) in [
            ("Пробчо", Sex::Male),
            ("Тестимир", Sex::Male),
            ("Макетко", Sex::Male),
            ("Моделин", Sex::Male),
            ("Примерко", Sex::Male),
            ("Пробка", Sex::Female),
            ("Тестина", Sex::Female),
        ] {
            let mut data = person(given, "");
            data.sex = sex;
            family
                .ids
                .insert(given, family.tree.create_person(data).unwrap());
        }
        let ids = &family.ids;
        let insert = |id: i64, partner: Option<&str>, children: &[&str]| {
            let partner = partner.map_or("NULL".to_string(), |name| ids[name].to_string());
            let mut sql = format!(
                "INSERT INTO family (id, kind, partner1_id) VALUES ({id}, 'unknown', {partner});"
            );
            for name in children {
                sql += &format!(
                    "INSERT INTO family_child (family_id, person_id, relation1, relation2)
                     VALUES ({id}, {}, 'biological', 'biological');",
                    ids[name]
                );
            }
            sql
        };
        // Пробчо → Самуил → Никола (the great-grandfather of Иван is Самуил's son).
        let sql = [
            insert(9, None, &["Пробчо", "Тестимир", "Макетко"]),
            insert(10, Some("Пробчо"), &["Самуил"]),
            insert(11, Some("Самуил"), &["Никола"]),
            insert(12, Some("Тестимир"), &["Пробка"]),
            insert(13, Some("Моделин"), &["Макетко", "Примерко"]),
            insert(14, Some("Тестина"), &["Пробка"]),
        ]
        .concat();
        family.tree.conn.execute_batch(&sql).unwrap();
        family
    }

    #[test]
    fn siblings_with_unknown_parents_are_full_siblings() {
        use StepKind::*;
        let family = with_unknown_parents();
        let found = family.between("Пробчо", "Тестимир");
        let path = found.blood.unwrap();
        assert_eq!(family.kinds(&path), named(&[(Sibling, "Тестимир")]));
        assert!(!path.steps[0].half);
        assert!(path.steps[0].via.is_empty());
        assert_eq!(path.people.len(), 2);
        assert_eq!(found.marriage, None);
    }

    #[test]
    fn kinship_goes_through_siblings_with_unknown_parents() {
        use StepKind::*;
        let family = with_unknown_parents();
        // The brother of a great-great-grandfather, and the other way round.
        let found = family.between("Иван", "Тестимир");
        assert_eq!(
            family.kinds(found.blood.as_ref().unwrap()),
            named(&[
                (Parent, "Петър"),
                (Parent, "Никола"),
                (Parent, "Самуил"),
                (Parent, "Пробчо"),
                (Sibling, "Тестимир"),
            ])
        );
        assert_eq!(found.marriage, None);
        let back = family.between("Тестимир", "Самуил").blood.unwrap();
        assert_eq!(
            family.kinds(&back),
            named(&[(Sibling, "Пробчо"), (Child, "Самуил")])
        );
        // Cousins: the children of two such siblings.
        let cousins = family.between("Самуил", "Пробка").blood.unwrap();
        assert_eq!(
            family.kinds(&cousins),
            named(&[(Parent, "Пробчо"), (Sibling, "Тестимир"), (Child, "Пробка")])
        );
        assert!(!cousins.steps[1].half);
    }

    #[test]
    fn blood_through_unknown_parents_wins_over_a_longer_in_law_path() {
        use StepKind::*;
        let family = with_unknown_parents();
        // Пробка marries Самуил's son: a partner path that is shorter is still shown.
        let sql = format!(
            "INSERT INTO family (id, kind, partner1_id, partner2_id) VALUES (15, 'marriage', {}, {});",
            family.id("Никола"),
            family.id("Пробка")
        );
        family.tree.conn.execute_batch(&sql).unwrap();
        let found = family.between("Пробчо", "Тестимир");
        assert!(found.blood.is_some());
        assert_eq!(found.marriage, None);
        let found = family.between("Никола", "Пробка");
        assert_eq!(found.blood.unwrap().steps.len(), 4);
        assert_eq!(
            family.kinds(found.marriage.as_ref().unwrap()),
            named(&[(Partner, "Пробка")])
        );
    }

    #[test]
    fn a_sibling_with_unknown_and_known_parents_keeps_both_links() {
        use StepKind::*;
        let family = with_unknown_parents();
        for other in ["Примерко", "Пробчо"] {
            let path = family.between("Макетко", other).blood.unwrap();
            assert_eq!(family.kinds(&path), named(&[(Sibling, other)]));
        }
        let path = family.between("Примерко", "Пробчо").marriage.unwrap();
        assert_eq!(
            family.kinds(&path),
            named(&[(Sibling, "Макетко"), (Sibling, "Пробчо")])
        );
        // Also in the same family with a known father: still one step, not half.
        let sql = format!(
            "INSERT INTO family_child (family_id, person_id, relation1, relation2)
             VALUES (13, {}, 'biological', 'biological');",
            family.id("Пробчо")
        );
        family.tree.conn.execute_batch(&sql).unwrap();
        let path = family.between("Макетко", "Пробчо").blood.unwrap();
        assert_eq!(family.kinds(&path), named(&[(Sibling, "Пробчо")]));
        assert!(!path.steps[0].half);
        assert_eq!(path.steps[0].via.len(), 1);
    }

    #[test]
    fn strangers_the_same_person_and_missing_people() {
        let family = family();
        let found = family.between("Иван", "Самуил");
        assert_eq!((found.blood, found.marriage), (None, None));
        let ivan = family.id("Иван");
        assert_eq!(
            family.tree.relationship(ivan, ivan).unwrap_err().code,
            ErrorCode::InvalidInput
        );
        assert_eq!(
            family.tree.relationship(ivan, 999).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }
}
