//! Ancestor and descendant charts (spec 6.11): the people around one person as trees,
//! a number of generations deep. The UI lays them out (d3-hierarchy) and draws them.

use super::TreeFile;
use super::families::{
    BirthOrder, ChildRelation, PersonBrief, birth_order, child_rows, couples_by_date,
    families_as_child, partners_of, person_brief, sort_by_birth,
};
use super::people::{Sex, all_briefs, person_exists, person_missing};
use crate::error::AppResult;
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};

/// Most generations a chart shows (the person counts as the first).
pub const MAX_GENERATIONS: u32 = 10;

/// A person in the ancestor chart with their parents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AncestorNode {
    pub person: PersonBrief,
    /// The father (or the first parent) first, then the mother.
    pub parents: Vec<AncestorNode>,
    /// The chart stops here, but the person has parents.
    pub has_more: bool,
}

/// A person in the descendant chart with their partners and children.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DescendantNode {
    pub person: PersonBrief,
    /// The partners of the person, by the date of the couple.
    pub partners: Vec<PersonBrief>,
    /// The children of all couples, couple by couple and by birth.
    pub children: Vec<DescendantNode>,
    /// The chart stops here, but the person has children.
    pub has_more: bool,
}

/// Up to this many people the whole tree reads them one by one, beyond it all at once.
pub(super) const BRIEFS_ONE_BY_ONE: usize = 200;

/// Everyone connected to a person through parents, children and partners (spec 6.13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WholeTree {
    /// The person first, then the others in the order they were reached.
    pub people: Vec<PersonBrief>,
    pub families: Vec<WholeFamily>,
}

/// A couple of the whole tree, with the ids of its people.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WholeFamily {
    pub id: i64,
    /// One or two partners (none for a couple of only children).
    pub partners: Vec<i64>,
    /// By birth.
    pub children: Vec<i64>,
}

impl TreeFile {
    /// Everyone connected to the person, and the couples between them (spec 6.13).
    /// The families are read at once and walked in memory: a big file has thousands.
    pub fn whole_tree(&self, person: i64) -> AppResult<WholeTree> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        let conn = &self.conn;
        let mut partners: HashMap<i64, Vec<i64>> = HashMap::new();
        let mut as_partner: HashMap<i64, Vec<i64>> = HashMap::new();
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
            let members: Vec<i64> = [first, second].into_iter().flatten().collect();
            for &member in &members {
                as_partner.entry(member).or_default().push(family);
            }
            partners.insert(family, members);
        }
        // Everybody's first birth, for the order of the children.
        let mut births: HashMap<i64, (i64, Option<String>)> = HashMap::new();
        let mut stmt = conn.prepare(
            "SELECT person_id, date_sort, time FROM event
             WHERE kind = 'birth' AND person_id IS NOT NULL AND date_sort IS NOT NULL
             ORDER BY date_sort, time IS NULL, time, id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, (row.get(1)?, row.get(2)?)))
        })?;
        for row in rows {
            let (person, birth) = row?;
            births.entry(person).or_insert(birth);
        }
        // Children by birth, then in the order they were added (like `sort_by_birth`).
        let mut children: HashMap<i64, Vec<(BirthOrder, i64, i64)>> = HashMap::new();
        let mut as_child: HashMap<i64, Vec<i64>> = HashMap::new();
        let mut stmt = conn
            .prepare("SELECT family_id, id, person_id FROM family_child ORDER BY family_id, id")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (family, link, child) = row?;
            let born = birth_order(births.get(&child).cloned());
            children
                .entry(family)
                .or_default()
                .push((born, link, child));
            let families = as_child.entry(child).or_default();
            if !families.contains(&family) {
                families.push(family);
            }
        }
        for list in children.values_mut() {
            list.sort();
        }

        let mut seen_people = HashSet::from([person]);
        let mut order = vec![person];
        let mut queue = VecDeque::from([person]);
        let mut seen_families = HashSet::new();
        let mut families = Vec::new();
        let none = Vec::new();
        while let Some(current) = queue.pop_front() {
            let own = as_child.get(&current).unwrap_or(&none);
            let couples = as_partner.get(&current).unwrap_or(&none);
            for &family in own.iter().chain(couples) {
                if !seen_families.insert(family) {
                    continue;
                }
                let family_partners = partners.get(&family).cloned().unwrap_or_default();
                let mut family_children: Vec<i64> = Vec::new();
                for &(_, _, child) in children.get(&family).map_or(&[][..], Vec::as_slice) {
                    if !family_children.contains(&child) {
                        family_children.push(child);
                    }
                }
                for &member in family_partners.iter().chain(&family_children) {
                    if seen_people.insert(member) {
                        order.push(member);
                        queue.push_back(member);
                    }
                }
                families.push(WholeFamily {
                    id: family,
                    partners: family_partners,
                    children: family_children,
                });
            }
        }

        // A few people one at a time; many at once (reading everybody is faster then).
        let people = if order.len() > BRIEFS_ONE_BY_ONE {
            let mut briefs = all_briefs(conn)?;
            order
                .into_iter()
                .map(|id| briefs.remove(&id).ok_or_else(|| person_missing(id)))
                .collect::<AppResult<_>>()?
        } else {
            order
                .into_iter()
                .map(|id| person_brief(conn, id))
                .collect::<AppResult<_>>()?
        };
        Ok(WholeTree { people, families })
    }

    /// The ancestors of a person, `generations` deep (1 = only the person).
    pub fn ancestors(&self, person: i64, generations: u32) -> AppResult<AncestorNode> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        ancestor_node(&self.conn, person, generations.clamp(1, MAX_GENERATIONS))
    }

    /// The descendants of a person, `generations` deep (1 = only the person).
    pub fn descendants(&self, person: i64, generations: u32) -> AppResult<DescendantNode> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        descendant_node(&self.conn, person, generations.clamp(1, MAX_GENERATIONS))
    }
}

fn ancestor_node(conn: &Connection, person: i64, left: u32) -> AppResult<AncestorNode> {
    let parents = chart_parents(conn, person)?;
    let has_more = left <= 1 && !parents.is_empty();
    let parents = if left <= 1 {
        Vec::new()
    } else {
        parents
            .into_iter()
            .map(|parent| ancestor_node(conn, parent, left - 1))
            .collect::<AppResult<_>>()?
    };
    Ok(AncestorNode {
        person: person_brief(conn, person)?,
        parents,
        has_more,
    })
}

/// The parents the ancestor chart follows: those of the family where the person is a
/// biological child (of at least one partner), or else of the first family. The father
/// comes first.
pub(super) fn chart_parents(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
    let mut chosen = None;
    for family in families_as_child(conn, person)? {
        let partners = partners_of(conn, family)?;
        let biological = child_rows(conn, family)?
            .iter()
            .find(|row| row.person == person)
            .is_some_and(|row| {
                (0..2)
                    .any(|i| partners[i].is_some() && row.relations[i] == ChildRelation::Biological)
            });
        if biological {
            chosen = Some(partners);
            break;
        }
        chosen.get_or_insert(partners);
    }
    let mut parents: Vec<(bool, i64)> = Vec::new();
    for parent in chosen.into_iter().flatten().flatten() {
        let sex: Option<String> = conn
            .prepare_cached("SELECT sex FROM person WHERE id = ?1")?
            .query_row([parent], |row| row.get(0))
            .optional()?;
        let female = sex.as_deref() == Some(Sex::Female.as_str());
        parents.push((female, parent));
    }
    // Stable: two fathers or two mothers keep their order.
    parents.sort_by_key(|&(female, _)| female);
    Ok(parents.into_iter().map(|(_, id)| id).collect())
}

fn descendant_node(conn: &Connection, person: i64, left: u32) -> AppResult<DescendantNode> {
    let mut partners = Vec::new();
    let mut children: Vec<i64> = Vec::new();
    for couple in couples_by_date(conn, person)? {
        if let Some(partner) = partners_of(conn, couple)?
            .into_iter()
            .flatten()
            .find(|&id| id != person)
        {
            partners.push(person_brief(conn, partner)?);
        }
        let mut rows = child_rows(conn, couple)?;
        sort_by_birth(conn, &mut rows, |row| (row.person, row.link))?;
        for row in rows {
            if !children.contains(&row.person) {
                children.push(row.person);
            }
        }
    }
    let has_more = left <= 1 && !children.is_empty();
    let children = if left <= 1 {
        Vec::new()
    } else {
        children
            .into_iter()
            .map(|child| descendant_node(conn, child, left - 1))
            .collect::<AppResult<_>>()?
    };
    Ok(DescendantNode {
        person: person_brief(conn, person)?,
        partners,
        children,
        has_more,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::events::{EventData, EventKind};
    use crate::tree::families::{NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};

    fn born(given: &str, sex: Sex, in_year: i32) -> PersonData {
        let mut data = person(given, "");
        data.sex = sex;
        data.events = vec![EventData {
            date: Some(date(DateKind::Plain, year(in_year))),
            ..EventData::new(EventKind::Birth)
        }];
        data
    }

    fn add(tree: &mut TreeFile, to: i64, kind: RelativeKind, data: PersonData) -> i64 {
        add_as(tree, to, kind, data, ChildRelation::Biological)
    }

    fn add_as(
        tree: &mut TreeFile,
        to: i64,
        kind: RelativeKind,
        data: PersonData,
        relation: ChildRelation,
    ) -> i64 {
        tree.add_relative(
            to,
            NewRelative {
                kind,
                person: RelativeRef::New(Box::new(data)),
                family_id: None,
                relation,
            },
        )
        .unwrap()
    }

    fn names(nodes: &[AncestorNode]) -> Vec<&str> {
        nodes.iter().map(|n| n.person.name.given.as_str()).collect()
    }

    #[test]
    fn ancestors_follow_the_biological_parents_father_first_up_to_the_limit() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1950)).unwrap();
        // The mother is added first, but the father comes first in the chart.
        let mother = add(
            &mut tree,
            ivan,
            RelativeKind::Mother,
            born("Мария", Sex::Female, 1925),
        );
        let father = add(
            &mut tree,
            ivan,
            RelativeKind::Father,
            born("Георги", Sex::Male, 1920),
        );
        add(
            &mut tree,
            father,
            RelativeKind::Father,
            born("Стоян", Sex::Male, 1890),
        );
        add(
            &mut tree,
            mother,
            RelativeKind::Mother,
            born("Вела", Sex::Female, 1895),
        );
        // Adoptive parents are not followed while there are biological ones.
        let adoptive = tree.create_person(born("Петър", Sex::Male, 1915)).unwrap();
        tree.add_relative(
            ivan,
            NewRelative {
                kind: RelativeKind::Father,
                person: RelativeRef::Existing(adoptive),
                family_id: None,
                relation: ChildRelation::Adopted,
            },
        )
        .ok();

        let chart = tree.ancestors(ivan, 3).unwrap();
        assert_eq!(names(&chart.parents), vec!["Георги", "Мария"]);
        assert_eq!(names(&chart.parents[0].parents), vec!["Стоян"]);
        assert_eq!(names(&chart.parents[1].parents), vec!["Вела"]);
        assert!(!chart.has_more);

        let short = tree.ancestors(ivan, 2).unwrap();
        assert!(short.parents.iter().all(|p| p.parents.is_empty()));
        assert!(short.parents.iter().all(|p| p.has_more));

        let only = tree.ancestors(ivan, 1).unwrap();
        assert!(only.parents.is_empty() && only.has_more);
    }

    #[test]
    fn adoptive_parents_are_followed_when_there_are_no_others() {
        let (_dir, mut tree) = new_tree();
        let anna = tree.create_person(born("Анна", Sex::Female, 1930)).unwrap();
        add_as(
            &mut tree,
            anna,
            RelativeKind::Father,
            born("Иван", Sex::Male, 1900),
            ChildRelation::Adopted,
        );
        let chart = tree.ancestors(anna, 4).unwrap();
        assert_eq!(names(&chart.parents), vec!["Иван"]);
    }

    #[test]
    fn descendants_go_couple_by_couple_with_partners() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1890)).unwrap();
        add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            born("Елена", Sex::Female, 1895),
        );
        let stoyan = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Стоян", Sex::Male, 1922),
        );
        add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Анна", Sex::Female, 1920),
        );
        add(
            &mut tree,
            stoyan,
            RelativeKind::Child,
            born("Петър", Sex::Male, 1950),
        );

        let chart = tree.descendants(ivan, 3).unwrap();
        assert_eq!(chart.partners.len(), 1);
        assert_eq!(chart.partners[0].name.given, "Елена");
        let kids: Vec<&str> = chart
            .children
            .iter()
            .map(|c| c.person.name.given.as_str())
            .collect();
        assert_eq!(kids, vec!["Анна", "Стоян"], "by birth");
        assert_eq!(chart.children[1].children[0].person.name.given, "Петър");

        let short = tree.descendants(ivan, 2).unwrap();
        assert!(short.children[1].children.is_empty());
        assert!(short.children[1].has_more);
        assert!(!short.children[0].has_more);
    }

    #[test]
    fn the_whole_tree_holds_everyone_connected_and_their_couples() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1890)).unwrap();
        let elena = add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            born("Елена", Sex::Female, 1895),
        );
        let stoyan = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Стоян", Sex::Male, 1922),
        );
        add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Анна", Sex::Female, 1920),
        );
        // Elena's father, and her brother with his wife: relatives by marriage.
        let father = add(
            &mut tree,
            elena,
            RelativeKind::Father,
            born("Петко", Sex::Male, 1860),
        );
        let brother = add(
            &mut tree,
            father,
            RelativeKind::Child,
            born("Никола", Sex::Male, 1898),
        );
        add(
            &mut tree,
            brother,
            RelativeKind::Partner,
            born("Вера", Sex::Female, 1900),
        );
        // Someone not connected at all.
        let stranger = tree.create_person(born("Друг", Sex::Male, 1900)).unwrap();

        let whole = tree.whole_tree(stoyan).unwrap();
        let mut names: Vec<&str> = whole.people.iter().map(|p| p.name.given.as_str()).collect();
        assert_eq!(names[0], "Стоян", "the person first");
        names.sort_unstable();
        assert_eq!(
            names,
            vec!["Анна", "Вера", "Елена", "Иван", "Никола", "Петко", "Стоян"]
        );
        assert!(whole.people.iter().all(|p| p.id != stranger));
        assert_eq!(whole.families.len(), 3);
        let couple = whole
            .families
            .iter()
            .find(|f| f.partners.contains(&ivan))
            .unwrap();
        assert_eq!(couple.partners, vec![ivan, elena]);
        let kids: Vec<i64> = couple.children.clone();
        assert_eq!(kids.len(), 2);
        assert_eq!(kids[1], stoyan, "by birth");

        let alone = tree.whole_tree(stranger).unwrap();
        assert_eq!(alone.people.len(), 1);
        assert!(alone.families.is_empty());
        assert_eq!(
            tree.whole_tree(9999).unwrap_err().code,
            crate::error::ErrorCode::RecordNotFound
        );
    }

    #[test]
    fn a_big_whole_tree_reads_the_same_people_at_once() {
        let (_dir, mut tree) = new_tree();
        let root = tree.create_person(born("Аз", Sex::Male, 2000)).unwrap();
        let mut layer = vec![root];
        let mut count = 1;
        while count <= BRIEFS_ONE_BY_ONE {
            let mut next = Vec::new();
            for &parent in &layer {
                add(
                    &mut tree,
                    parent,
                    RelativeKind::Partner,
                    born("Жена", Sex::Female, 1990),
                );
                for year in [2020, 2018] {
                    next.push(add(
                        &mut tree,
                        parent,
                        RelativeKind::Child,
                        born("Дете", Sex::Male, year),
                    ));
                }
                count += 3;
            }
            layer = next;
        }
        tree.update_person(root, born("Аз", Sex::Male, 1900))
            .unwrap();

        let whole = tree.whole_tree(root).unwrap();
        assert_eq!(whole.people.len(), count);
        assert_eq!(whole.people[0].id, root);
        for brief in &whole.people {
            assert_eq!(brief, &person_brief(&tree.conn, brief.id).unwrap());
        }
        assert!(whole.people[0].deceased, "born more than 110 years ago");
        let first = whole
            .families
            .iter()
            .find(|f| f.partners[0] == root)
            .unwrap();
        let years: Vec<i32> = first
            .children
            .iter()
            .map(|id| {
                let brief = whole.people.iter().find(|p| p.id == *id).unwrap();
                brief.birth.as_ref().unwrap().start.as_ref().unwrap().year
            })
            .collect();
        assert_eq!(years, vec![2018, 2020], "by birth");
    }

    #[test]
    fn ten_generations_of_ancestors() {
        let (_dir, mut tree) = new_tree();
        let root = tree.create_person(born("Аз", Sex::Male, 2000)).unwrap();
        // A full binary pedigree, 10 generations: 1023 people.
        let mut generation = vec![root];
        for level in 1..10 {
            let mut next = Vec::new();
            for &child in &generation {
                let year = 2000 - 25 * level;
                next.push(add(
                    &mut tree,
                    child,
                    RelativeKind::Father,
                    born("Баща", Sex::Male, year),
                ));
                next.push(add(
                    &mut tree,
                    child,
                    RelativeKind::Mother,
                    born("Майка", Sex::Female, year),
                ));
            }
            generation = next;
        }
        fn count(node: &AncestorNode) -> usize {
            1 + node.parents.iter().map(count).sum::<usize>()
        }
        let chart = tree.ancestors(root, MAX_GENERATIONS).unwrap();
        assert_eq!(count(&chart), 1023);
        // More than the limit is cut to the limit.
        assert_eq!(count(&tree.ancestors(root, 99).unwrap()), 1023);
    }

    #[test]
    fn charts_refuse_a_missing_person() {
        let (_dir, tree) = new_tree();
        assert!(tree.ancestors(7, 4).is_err());
        assert!(tree.descendants(7, 4).is_err());
    }

    fn born_at(given: &str, time: Option<&str>) -> PersonData {
        let mut data = person(given, "");
        data.events = vec![EventData {
            date: Some(date(DateKind::Plain, on(1920, 3, 5))),
            time: time.map(String::from),
            ..EventData::new(EventKind::Birth)
        }];
        data
    }

    #[test]
    fn twins_go_by_the_time_of_birth() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1890)).unwrap();
        let ids: Vec<i64> = [None, Some("14:45"), Some("09:30"), None]
            .into_iter()
            .map(|time| add(&mut tree, ivan, RelativeKind::Child, born_at("Дете", time)))
            .collect();
        let whole = tree.whole_tree(ivan).unwrap();
        assert_eq!(
            whole.families[0].children,
            vec![ids[2], ids[1], ids[0], ids[3]]
        );
    }
}
