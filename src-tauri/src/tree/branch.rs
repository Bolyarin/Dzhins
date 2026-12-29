//! Who is around some people: their ancestors, descendants and partners. One rule for the
//! quick buttons of the selection (spec 4.4) and for "only a branch" in the GEDCOM export
//! (spec 8.2), which works on places in a list instead of database ids.

use super::TreeFile;
use super::families::ChildRelation;
use crate::error::AppResult;
use serde::Deserialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::Hash;

/// Whom a quick button adds to the chosen people.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Around {
    Ancestors,
    Descendants,
    Partners,
}

/// Parents and children (born or adopted, as in the relationship calculator), and couples.
pub struct Kin<T> {
    parents: HashMap<T, Vec<T>>,
    children: HashMap<T, Vec<T>>,
    couples: Vec<(T, T)>,
}

impl<T: Copy + Eq + Hash> Kin<T> {
    pub fn new() -> Self {
        Self {
            parents: HashMap::new(),
            children: HashMap::new(),
            couples: Vec::new(),
        }
    }

    pub fn add_child(&mut self, child: T, parent: T, relation: ChildRelation) {
        if !matches!(relation, ChildRelation::Step | ChildRelation::Foster) {
            self.parents.entry(child).or_default().push(parent);
            self.children.entry(parent).or_default().push(child);
        }
    }

    pub fn add_couple(&mut self, partner1: T, partner2: T) {
        self.couples.push((partner1, partner2));
    }

    /// The people themselves and their ancestors, up to so many generations.
    pub fn ancestors(&self, people: &HashSet<T>, generations: Option<u32>) -> HashSet<T> {
        walk(&self.parents, people, generations)
    }

    /// The people themselves and their descendants, down to so many generations.
    pub fn descendants(&self, people: &HashSet<T>, generations: Option<u32>) -> HashSet<T> {
        walk(&self.children, people, generations)
    }

    /// The people themselves and their partners.
    pub fn with_partners(&self, people: &HashSet<T>) -> HashSet<T> {
        let mut all = people.clone();
        for &(a, b) in &self.couples {
            if people.contains(&a) {
                all.insert(b);
            }
            if people.contains(&b) {
                all.insert(a);
            }
        }
        all
    }
}

fn walk<T: Copy + Eq + Hash>(
    links: &HashMap<T, Vec<T>>,
    from: &HashSet<T>,
    generations: Option<u32>,
) -> HashSet<T> {
    let mut seen = from.clone();
    let mut queue: VecDeque<(T, u32)> = from.iter().map(|&person| (person, 0)).collect();
    while let Some((person, depth)) = queue.pop_front() {
        if generations.is_some_and(|limit| depth >= limit) {
            continue;
        }
        for &next in links.get(&person).into_iter().flatten() {
            if seen.insert(next) {
                queue.push_back((next, depth.saturating_add(1)));
            }
        }
    }
    seen
}

impl TreeFile {
    /// Those of the people who (still) exist, plus the ones a quick button adds for all
    /// of them, by id.
    pub fn extend_selection(&self, people: &[i64], add: Option<Around>) -> AppResult<Vec<i64>> {
        let wanted: HashSet<i64> = people.iter().copied().collect();
        let known: HashSet<i64> = self
            .conn
            .prepare("SELECT id FROM person")?
            .query_map([], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        let mut chosen: HashSet<i64> = wanted.intersection(&known).copied().collect();
        if let Some(add) = add {
            let kin = self.kin()?;
            chosen = match add {
                Around::Ancestors => kin.ancestors(&chosen, None),
                Around::Descendants => kin.descendants(&chosen, None),
                Around::Partners => kin.with_partners(&chosen),
            };
        }
        let mut chosen: Vec<i64> = chosen.into_iter().collect();
        chosen.sort_unstable();
        Ok(chosen)
    }

    fn kin(&self) -> AppResult<Kin<i64>> {
        let mut kin = Kin::new();
        for (partner, relation) in [("partner1_id", "relation1"), ("partner2_id", "relation2")] {
            let mut stmt = self.conn.prepare(&format!(
                "SELECT family_child.person_id, {partner}, {relation}
                 FROM family_child JOIN family ON family.id = family_child.family_id
                 WHERE {partner} IS NOT NULL"
            ))?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let relation = ChildRelation::parse(&row.get::<_, String>(2)?)?;
                kin.add_child(row.get(0)?, row.get(1)?, relation);
            }
        }
        let mut stmt = self.conn.prepare(
            "SELECT partner1_id, partner2_id FROM family
             WHERE partner1_id IS NOT NULL AND partner2_id IS NOT NULL",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            kin.add_couple(row.get(0)?, row.get(1)?);
        }
        Ok(kin)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::people::tests::new_tree;

    #[test]
    fn extends_the_chosen_people() {
        let (_dir, tree) = new_tree();
        // 1 + 2 have 3 (whose stepfather is 9), 4 (fostered) and 5 (adopted); 3 + 6 have 7;
        // 8 is alone.
        tree.conn
            .execute_batch(
                "INSERT INTO person (id, created_at, updated_at)
                     VALUES (1,0,0), (2,0,0), (3,0,0), (4,0,0), (5,0,0), (6,0,0), (7,0,0),
                            (8,0,0), (9,0,0);
                 INSERT INTO family (id, partner1_id, partner2_id)
                     VALUES (1, 1, 2), (2, 6, 3), (3, 9, NULL);
                 INSERT INTO family_child (family_id, person_id, relation1, relation2)
                     VALUES (1, 3, 'biological', 'unknown'), (1, 4, 'foster', 'foster'),
                            (1, 5, 'adopted', 'step'), (2, 7, 'biological', 'biological'),
                            (3, 3, 'step', 'unknown');",
            )
            .unwrap();
        let extend = |people: &[i64], add| tree.extend_selection(people, add).unwrap();
        assert_eq!(extend(&[7], Some(Around::Ancestors)), [1, 2, 3, 6, 7]);
        assert_eq!(extend(&[1], Some(Around::Descendants)), [1, 3, 5, 7]);
        assert_eq!(extend(&[2], Some(Around::Descendants)), [2, 3, 7]);
        assert_eq!(extend(&[9], Some(Around::Descendants)), [9]);
        assert_eq!(extend(&[3, 8], Some(Around::Partners)), [3, 6, 8]);
        // For all of them at once, without those who are not there any more.
        assert_eq!(
            extend(&[8, 5, 7, 99], Some(Around::Ancestors)),
            [1, 2, 3, 5, 6, 7, 8]
        );
        assert_eq!(extend(&[8, 99, 3, 8], None), [3, 8]);
        assert!(extend(&[], Some(Around::Partners)).is_empty());
    }

    #[test]
    fn a_loop_ends() {
        let mut kin = Kin::new();
        kin.add_child('a', 'b', ChildRelation::Biological);
        kin.add_child('b', 'a', ChildRelation::Biological);
        assert_eq!(kin.ancestors(&HashSet::from(['a']), None).len(), 2);
    }
}
