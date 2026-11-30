//! Ancestor and descendant charts (spec 6.11): the people around one person as trees,
//! a number of generations deep. The UI lays them out (d3-hierarchy) and draws them.

use super::TreeFile;
use super::families::{
    ChildRelation, PersonBrief, child_rows, couples_by_date, families_as_child, partners_of,
    person_brief, sort_by_birth,
};
use super::people::{Sex, person_exists, person_missing};
use crate::error::AppResult;
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;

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

impl TreeFile {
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
fn chart_parents(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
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
    use crate::tree::dates::tests::{date, year};
    use crate::tree::events::{EventData, EventKind};
    use crate::tree::families::{NewRelative, RelativeKind, RelativeRef};
    use crate::tree::people::PersonData;
    use crate::tree::people::tests::{new_tree, person};

    fn born(given: &str, sex: Sex, in_year: i32) -> PersonData {
        let mut data = person(given, "");
        data.sex = sex;
        data.events = vec![EventData {
            id: None,
            kind: EventKind::Birth,
            custom_kind: String::new(),
            date: Some(date(DateKind::Plain, year(in_year))),
            place: None,
            description: String::new(),
            note: String::new(),
            citations: Vec::new(),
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
}
