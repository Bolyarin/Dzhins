//! Couples (families) and their children (spec 5.6), and the kinship questions that the
//! family section of the person form asks: parents, partners, children, siblings and
//! half-siblings (spec 6.4).
//!
//! A family has up to two partners and any number of children. Each child has its own
//! relation (biological, adopted, …) to each partner. A person can be a child in several
//! families (e.g. birth parents and adoptive parents) and a partner in several (remarriage).

use super::TreeFile;
use super::clans::keep_clans;
use super::dates::{DateValue, date_from_column};
use super::events::{EventData, EventOwner, owner_events, save_events};
use super::history::{Action, ChangeLabel, Edit};
use super::media::{MediaOwner, unlink_all};
use super::media::{ProfilePhoto, profile_photo};
use super::people::{
    LivingStatus, NameFields, PersonData, Sex, insert_person, life_of, main_name, now,
    person_exists, person_missing,
};
use super::sources::{
    CitationData, CitationOwner, cleaned_citations, cleaned_note, owner_citations, save_citations,
};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};

text_enum!(FamilyKind {
    Marriage = "marriage",
    CivilUnion = "civil_union",
    Cohabitation = "cohabitation",
    Unknown = "unknown",
});

text_enum!(
    /// How a child is related to one of the partners of its family.
    ChildRelation {
        Biological = "biological",
        Adopted = "adopted",
        Step = "step",
        Foster = "foster",
        Unknown = "unknown",
    }
);

text_enum!(
    /// Whether a child inherits the clans of a parent (spec 5.13); `Auto` is as the
    /// relation says.
    ClanInherit {
        Auto = "auto",
        On = "on",
        Off = "off",
    }
);

impl ClanInherit {
    pub fn inherits(self, relation: ChildRelation) -> bool {
        match self {
            Self::Auto => matches!(relation, ChildRelation::Biological | ChildRelation::Unknown),
            Self::On => true,
            Self::Off => false,
        }
    }
}

text_enum!(
    /// What the quick-add buttons add (spec 6.4).
    RelativeKind {
        Father = "father",
        Mother = "mother",
        Partner = "partner",
        Child = "child",
        Sibling = "sibling",
    }
);

text_enum!(
    /// Where a sibling stands by birth, seen from the person; unknown when one of the
    /// two has no birth date.
    SiblingPosition {
        Older = "older",
        Younger = "younger",
        Unknown = "unknown",
    }
);

fn biological() -> ChildRelation {
    ChildRelation::Biological
}

fn auto() -> ClanInherit {
    ClanInherit::Auto
}

/// A child of a family as the family form sends it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildData {
    pub person_id: i64,
    /// The relation to partner 1.
    #[serde(default = "biological")]
    pub relation1: ChildRelation,
    /// The relation to partner 2.
    #[serde(default = "biological")]
    pub relation2: ChildRelation,
    /// Whether the child inherits the clans of partner 1.
    #[serde(default = "auto")]
    pub inherit1: ClanInherit,
    /// The same for partner 2.
    #[serde(default = "auto")]
    pub inherit2: ClanInherit,
}

impl ChildData {
    fn link(&self) -> ChildLink {
        ChildLink {
            relations: [self.relation1, self.relation2],
            inherits: [self.inherit1, self.inherit2],
        }
    }
}

/// How a child is connected with partner 1 and with partner 2 of its family.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct ChildLink {
    pub(super) relations: [ChildRelation; 2],
    pub(super) inherits: [ClanInherit; 2],
}

impl ChildLink {
    /// With these relations, and the clans as the relations say.
    fn new(relations: [ChildRelation; 2]) -> Self {
        Self {
            relations,
            inherits: [ClanInherit::Auto; 2],
        }
    }

    pub(super) fn values(self) -> [(&'static str, Value); 4] {
        [
            ("relation1", self.relations[0].into()),
            ("relation2", self.relations[1].into()),
            ("inherit1", self.inherits[0].into()),
            ("inherit2", self.inherits[1].into()),
        ]
    }
}

/// Everything the family form changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyData {
    pub kind: FamilyKind,
    #[serde(default)]
    pub partner1: Option<i64>,
    #[serde(default)]
    pub partner2: Option<i64>,
    #[serde(default)]
    pub events: Vec<EventData>,
    /// By birth when read; the order sent does not matter (the children are always
    /// shown by birth).
    #[serde(default)]
    pub children: Vec<ChildData>,
    /// A formatted note (HTML; "" for none).
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub citations: Vec<CitationData>,
}

impl FamilyData {
    fn cleaned(self) -> AppResult<Self> {
        if self.partner1.is_some() && self.partner1 == self.partner2 {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "the two partners are the same person",
            ));
        }
        let mut seen = HashSet::new();
        if self
            .children
            .iter()
            .any(|child| !seen.insert(child.person_id))
        {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "a child is listed twice",
            ));
        }
        let events = self
            .events
            .into_iter()
            .map(EventData::cleaned)
            .collect::<AppResult<_>>()?;
        // Without a parent there is nothing to choose; a parent added later must not
        // get the choice for the one before.
        let children = self
            .children
            .into_iter()
            .map(|child| ChildData {
                inherit1: self.partner1.map_or(ClanInherit::Auto, |_| child.inherit1),
                inherit2: self.partner2.map_or(ClanInherit::Auto, |_| child.inherit2),
                ..child
            })
            .collect();
        Ok(Self {
            events,
            children,
            note: cleaned_note(&self.note)?,
            citations: cleaned_citations(self.citations)?,
            ..self
        })
    }
}

/// A family as the family form gets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Family {
    pub id: i64,
    #[serde(flatten)]
    pub data: FamilyData,
}

/// Enough about a person to show them among relatives: "Иван Петров (1890–1950)".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonBrief {
    pub id: i64,
    pub sex: Sex,
    pub name: NameFields,
    pub birth: Option<DateValue>,
    pub death: Option<DateValue>,
    /// Where the first birth took place ("Баня, Пловдив, България"), or "".
    pub birth_place: String,
    /// The time ("HH:MM") and the date of registration of that birth.
    pub birth_time: Option<String>,
    pub birth_registered: Option<DateValue>,
    /// Whether the person counts as deceased (spec 5.1).
    pub deceased: bool,
    pub photo: Option<ProfilePhoto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildBrief {
    pub person: PersonBrief,
    pub relation1: ChildRelation,
    pub relation2: ChildRelation,
}

/// A family as the family section shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyBrief {
    pub id: i64,
    pub kind: FamilyKind,
    pub partner1: Option<PersonBrief>,
    pub partner2: Option<PersonBrief>,
    /// The date of the couple's first dated event (usually the marriage).
    pub date: Option<DateValue>,
    /// By birth; those without a date last, in the order they were added.
    pub children: Vec<ChildBrief>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingBrief {
    pub person: PersonBrief,
    /// Shares only one parent: a child of another couple of the father or the mother.
    pub half: bool,
    /// Follows the order of the siblings: the older ones first, the unknown ones last.
    pub position: SiblingPosition,
}

/// The relatives of one person, for the family section (spec 6.4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonFamily {
    /// The person themself.
    pub person: PersonBrief,
    /// The families the person is a child in.
    pub parents: Vec<FamilyBrief>,
    /// The families the person is a partner in, by date.
    pub couples: Vec<FamilyBrief>,
    /// By birth.
    pub siblings: Vec<SiblingBrief>,
}

/// The relative to add: someone already in the tree, or a new person.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RelativeRef {
    Existing(i64),
    New(Box<PersonData>),
}

/// What a quick-add button sends.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRelative {
    pub kind: RelativeKind,
    pub person: RelativeRef,
    /// For a child: the couple it belongs to (needed when the person has several).
    /// For a partner: a couple of the person with an empty place to fill (otherwise
    /// the partner makes a new couple).
    #[serde(default)]
    pub family_id: Option<i64>,
    /// For a parent or a child: how they are related.
    #[serde(default = "biological")]
    pub relation: ChildRelation,
}

impl TreeFile {
    pub fn get_family(&self, id: i64) -> AppResult<Family> {
        let row = family_row(&self.conn, id)?.ok_or_else(|| family_missing(id))?;
        let mut children = child_rows(&self.conn, id)?;
        sort_by_birth(&self.conn, &mut children, |child| {
            (child.person, child.link)
        })?;
        Ok(Family {
            id,
            data: FamilyData {
                kind: row.kind,
                partner1: row.partners[0],
                partner2: row.partners[1],
                events: owner_events(&self.conn, EventOwner::Family(id))?,
                children: children
                    .into_iter()
                    .map(|child| ChildData {
                        person_id: child.person,
                        relation1: child.how.relations[0],
                        relation2: child.how.relations[1],
                        inherit1: child.how.inherits[0],
                        inherit2: child.how.inherits[1],
                    })
                    .collect(),
                note: self.conn.query_row(
                    "SELECT note FROM family WHERE id = ?1",
                    [id],
                    |row| row.get(0),
                )?,
                citations: owner_citations(&self.conn, CitationOwner::Family(id))?,
            },
        })
    }

    /// Saves the family form: partners, type, events and children.
    pub fn update_family(&mut self, id: i64, data: FamilyData) -> AppResult<()> {
        let data = data.cleaned()?;
        let subject = family_subject(&self.conn, [data.partner1, data.partner2])?;
        self.edit(ChangeLabel::new(Action::EditFamily, subject), |edit| {
            write_family(edit, id, &data)?;
            Ok(())
        })
    }

    /// How many people would lose a clan by this change of a couple, if the children did
    /// not get it by hand (spec 5.13). Changes nothing.
    pub fn preview_update_family(&mut self, id: i64, data: FamilyData) -> AppResult<usize> {
        let data = data.cleaned()?;
        write_family(&mut Edit::untracked(&mut self.conn)?, id, &data)
    }

    /// Deletes a couple with its events. The people stay, and keep their clans.
    pub fn delete_family(&mut self, id: i64) -> AppResult<()> {
        let row = family_row(&self.conn, id)?.ok_or_else(|| family_missing(id))?;
        let subject = family_subject(&self.conn, row.partners)?;
        self.edit(ChangeLabel::new(Action::DeleteFamily, subject), |edit| {
            keep_clans(edit, None, |edit| delete_family_rows(edit, id))?;
            Ok(())
        })
    }

    /// As `preview_update_family`, for deleting the couple.
    pub fn preview_delete_family(&mut self, id: i64) -> AppResult<usize> {
        family_row(&self.conn, id)?.ok_or_else(|| family_missing(id))?;
        let mut edit = Edit::untracked(&mut self.conn)?;
        let ((), count) = keep_clans(&mut edit, None, |edit| delete_family_rows(edit, id))?;
        Ok(count)
    }

    /// The parents, couples and siblings of a person.
    pub fn person_family(&self, person_id: i64) -> AppResult<PersonFamily> {
        let conn = &self.conn;
        if !person_exists(conn, person_id)? {
            return Err(person_missing(person_id));
        }
        let parent_families = families_as_child(conn, person_id)?;
        let parents = parent_families
            .iter()
            .map(|&id| family_brief(conn, id))
            .collect::<AppResult<_>>()?;

        let couples = couples_by_date(conn, person_id)?
            .into_iter()
            .map(|id| family_brief(conn, id))
            .collect::<AppResult<_>>()?;

        // Full siblings share a family with the person; half-siblings are children of
        // another couple of one of the parents.
        let mut siblings: Vec<(i64, bool)> = Vec::new();
        for &family in &parent_families {
            for child in child_rows(conn, family)? {
                if child.person != person_id && !siblings.iter().any(|(id, _)| *id == child.person)
                {
                    siblings.push((child.person, false));
                }
            }
        }
        for parent in parents_of(conn, person_id)? {
            for family in families_as_partner(conn, parent)? {
                if parent_families.contains(&family) {
                    continue;
                }
                for child in child_rows(conn, family)? {
                    if child.person != person_id
                        && !siblings.iter().any(|(id, _)| *id == child.person)
                    {
                        siblings.push((child.person, true));
                    }
                }
            }
        }
        sort_by_birth(conn, &mut siblings, |&(person, _)| (person, person))?;
        let own_birth = birth_moment(conn, person_id)?;
        let siblings = siblings
            .into_iter()
            .map(|(id, half)| {
                Ok(SiblingBrief {
                    person: person_brief(conn, id)?,
                    half,
                    position: sibling_position(
                        (birth_moment(conn, id)?, id),
                        (own_birth.clone(), person_id),
                    ),
                })
            })
            .collect::<AppResult<_>>()?;

        Ok(PersonFamily {
            person: person_brief(conn, person_id)?,
            parents,
            couples,
            siblings,
        })
    }

    /// Adds a father, mother, partner, child or sibling of a person in one undo step
    /// (spec 6.4) and returns the relative's id.
    pub fn add_relative(&mut self, person_id: i64, relative: NewRelative) -> AppResult<i64> {
        let NewRelative {
            kind,
            person,
            family_id,
            relation,
        } = relative;
        let person = match person {
            RelativeRef::New(data) => RelativeRef::New(Box::new(data.cleaned()?)),
            existing => existing,
        };
        let subject = match &person {
            RelativeRef::New(data) => data.name.short(),
            RelativeRef::Existing(id) => main_name(&self.conn, *id)?.short(),
        };
        let action = match kind {
            RelativeKind::Father => Action::AddFather,
            RelativeKind::Mother => Action::AddMother,
            RelativeKind::Partner => Action::AddPartner,
            RelativeKind::Child => Action::AddChild,
            RelativeKind::Sibling => Action::AddSibling,
        };
        self.edit(ChangeLabel::new(action, subject), |edit| {
            if !person_exists(edit.conn(), person_id)? {
                return Err(person_missing(person_id));
            }
            let relative_id = match &person {
                RelativeRef::Existing(id) => {
                    if !person_exists(edit.conn(), *id)? {
                        return Err(person_missing(*id));
                    }
                    *id
                }
                RelativeRef::New(data) => insert_person(edit, data, now())?,
            };
            if relative_id == person_id {
                return Err(loop_error("a person cannot be their own relative"));
            }
            let family = match kind {
                RelativeKind::Father | RelativeKind::Mother => {
                    add_parent(edit, person_id, relative_id, relation)?
                }
                RelativeKind::Partner => {
                    if families_as_partner(edit.conn(), person_id)?
                        .iter()
                        .any(|&family| {
                            partners_of(edit.conn(), family)
                                .is_ok_and(|p| p.contains(&Some(relative_id)))
                        })
                    {
                        return Err(already_related("they are already a couple"));
                    }
                    match family_id {
                        // A couple of the person with an empty place (e.g. only children).
                        Some(family) => {
                            let partners = partners_of(edit.conn(), family)?;
                            if !partners.contains(&Some(person_id)) {
                                return Err(family_missing(family));
                            }
                            let column = match partners {
                                [None, _] => "partner1_id",
                                [_, None] => "partner2_id",
                                _ => {
                                    return Err(AppError::new(
                                        ErrorCode::InvalidInput,
                                        format!("family {family} already has two partners"),
                                    ));
                                }
                            };
                            edit.update("family", family, &[(column, relative_id.into())])?;
                            family
                        }
                        None => edit.insert(
                            "family",
                            &[
                                ("kind", FamilyKind::Marriage.into()),
                                ("partner1_id", person_id.into()),
                                ("partner2_id", relative_id.into()),
                            ],
                        )?,
                    }
                }
                RelativeKind::Child => {
                    let family = child_family(edit, person_id, family_id)?;
                    add_child(
                        edit,
                        family,
                        relative_id,
                        ChildLink::new([relation, relation]),
                    )?;
                    family
                }
                RelativeKind::Sibling => {
                    let family = sibling_family(edit, person_id)?;
                    add_child(
                        edit,
                        family,
                        relative_id,
                        ChildLink::new([biological(), biological()]),
                    )?;
                    family
                }
            };
            check_family(edit.conn(), family)?;
            Ok(relative_id)
        })
    }
}

/// Saves the (cleaned) family form and keeps the clans of children that lose a father.
/// Returns how many people would have lost one.
fn write_family(edit: &mut Edit<'_>, id: i64, data: &FamilyData) -> AppResult<usize> {
    let ((), count) = keep_clans(edit, None, |edit| {
        if family_row(edit.conn(), id)?.is_none() {
            return Err(family_missing(id));
        }
        let people = [data.partner1, data.partner2]
            .into_iter()
            .flatten()
            .chain(data.children.iter().map(|child| child.person_id));
        for person in people {
            if !person_exists(edit.conn(), person)? {
                return Err(person_missing(person));
            }
        }
        edit.update(
            "family",
            id,
            &[
                ("kind", data.kind.into()),
                ("partner1_id", data.partner1.into()),
                ("partner2_id", data.partner2.into()),
                ("note", Value::Text(data.note.clone())),
            ],
        )?;
        save_citations(edit, CitationOwner::Family(id), &data.citations)?;
        // Children are matched to the saved rows by person, so taking a child out
        // and putting it back keeps its row.
        let existing = child_rows(edit.conn(), id)?;
        let links: Vec<i64> = existing.iter().map(|child| child.link).collect();
        let link_of = |child: &ChildData| {
            existing
                .iter()
                .find(|row| row.person == child.person_id)
                .map(|row| row.link)
        };
        edit.sync(
            "family_child",
            &links,
            &data.children,
            link_of,
            |_, child| Ok(child_values(id, child.person_id, child.link())),
        )?;
        save_events(edit, EventOwner::Family(id), &data.events)?;
        check_family(edit.conn(), id)
    })?;
    Ok(count)
}

/// Takes a person out of all families (when the person is deleted). A family left
/// without partners and with fewer than two children is deleted with its events.
pub(super) fn remove_person_from_families(edit: &mut Edit<'_>, person: i64) -> AppResult<()> {
    let mut affected = Vec::new();
    for family in families_as_partner(edit.conn(), person)? {
        let partners = partners_of(edit.conn(), family)?;
        let values: Vec<(&str, Value)> =
            [("partner1_id", partners[0]), ("partner2_id", partners[1])]
                .into_iter()
                .filter(|(_, partner)| *partner == Some(person))
                .map(|(column, _)| (column, Value::Null))
                .collect();
        edit.update("family", family, &values)?;
        // A parent added later must not get the choice for this one.
        for child in child_rows(edit.conn(), family)? {
            let mut how = child.how;
            for (inherit, partner) in how.inherits.iter_mut().zip(partners) {
                if partner == Some(person) {
                    *inherit = ClanInherit::Auto;
                }
            }
            edit.update("family_child", child.link, &how.values())?;
        }
        affected.push(family);
    }
    let links: Vec<(i64, i64)> = {
        let mut stmt = edit.conn().prepare_cached(
            "SELECT id, family_id FROM family_child WHERE person_id = ?1 ORDER BY id",
        )?;
        let rows = stmt.query_map([person], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    for (link, family) in links {
        edit.delete("family_child", link)?;
        affected.push(family);
    }
    affected.sort_unstable();
    affected.dedup();
    for family in affected {
        let partners = partners_of(edit.conn(), family)?;
        if partners.iter().all(Option::is_none) && child_rows(edit.conn(), family)?.len() < 2 {
            delete_family_rows(edit, family)?;
        }
    }
    Ok(())
}

fn delete_family_rows(edit: &mut Edit<'_>, family: i64) -> AppResult<()> {
    save_events(edit, EventOwner::Family(family), &[])?;
    save_citations(edit, CitationOwner::Family(family), &[])?;
    unlink_all(edit, MediaOwner::Family(family))?;
    for child in child_rows(edit.conn(), family)? {
        edit.delete("family_child", child.link)?;
    }
    edit.delete("family", family)
}

/// Puts a parent into the first family of the child that has a free place, or into a
/// new family of their own.
fn add_parent(
    edit: &mut Edit<'_>,
    child: i64,
    parent: i64,
    relation: ChildRelation,
) -> AppResult<i64> {
    if parents_of(edit.conn(), child)?.contains(&parent) {
        return Err(already_related("already a parent of this person"));
    }
    for family in families_as_child(edit.conn(), child)? {
        let partners = partners_of(edit.conn(), family)?;
        let Some(slot) = partners.iter().position(Option::is_none) else {
            continue;
        };
        let (partner_column, relation_column, inherit_column) = if slot == 0 {
            ("partner1_id", "relation1", "inherit1")
        } else {
            ("partner2_id", "relation2", "inherit2")
        };
        edit.update("family", family, &[(partner_column, parent.into())])?;
        let link = child_rows(edit.conn(), family)?
            .into_iter()
            .find(|row| row.person == child)
            .map(|row| row.link)
            .ok_or_else(|| family_missing(family))?;
        edit.update(
            "family_child",
            link,
            &[
                (relation_column, relation.into()),
                (inherit_column, ClanInherit::Auto.into()),
            ],
        )?;
        return Ok(family);
    }
    let family = edit.insert(
        "family",
        &[
            ("kind", FamilyKind::Unknown.into()),
            ("partner1_id", parent.into()),
        ],
    )?;
    add_child(
        edit,
        family,
        child,
        ChildLink::new([relation, biological()]),
    )?;
    Ok(family)
}

/// The couple a new child of `parent` goes into: the chosen one, the only one, or a new
/// family with just this parent.
fn child_family(edit: &mut Edit<'_>, parent: i64, chosen: Option<i64>) -> AppResult<i64> {
    let couples = families_as_partner(edit.conn(), parent)?;
    match (chosen, couples.as_slice()) {
        (Some(family), _) if couples.contains(&family) => Ok(family),
        (Some(family), _) => Err(AppError::new(
            ErrorCode::RecordNotFound,
            format!("family {family} is not a couple of person {parent}"),
        )),
        (None, []) => edit.insert(
            "family",
            &[
                ("kind", FamilyKind::Unknown.into()),
                ("partner1_id", parent.into()),
            ],
        ),
        (None, [only]) => Ok(*only),
        (None, _) => Err(AppError::new(
            ErrorCode::InvalidInput,
            "the person has several couples; choose one for the child",
        )),
    }
}

/// The family a new sibling goes into: the person's (first) birth family, or a new
/// family without partners that holds both.
fn sibling_family(edit: &mut Edit<'_>, person: i64) -> AppResult<i64> {
    if let Some(&family) = families_as_child(edit.conn(), person)?.first() {
        return Ok(family);
    }
    let family = edit.insert("family", &[("kind", FamilyKind::Unknown.into())])?;
    add_child(
        edit,
        family,
        person,
        ChildLink::new([biological(), biological()]),
    )?;
    Ok(family)
}

fn add_child(edit: &mut Edit<'_>, family: i64, child: i64, how: ChildLink) -> AppResult<()> {
    if child_rows(edit.conn(), family)?
        .iter()
        .any(|row| row.person == child)
    {
        return Err(already_related("already a child of this family"));
    }
    edit.insert("family_child", &child_values(family, child, how))?;
    Ok(())
}

fn child_values(family: i64, person: i64, how: ChildLink) -> Vec<(&'static str, Value)> {
    let mut values = vec![("family_id", family.into()), ("person_id", person.into())];
    values.extend(how.values());
    values
}

/// Checks a family after a change: a family without partners needs two children, and
/// nobody may become their own parent or ancestor.
fn check_family(conn: &Connection, family: i64) -> AppResult<()> {
    let partners: Vec<i64> = partners_of(conn, family)?.into_iter().flatten().collect();
    let children = child_rows(conn, family)?;
    if partners.is_empty() && children.len() < 2 {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "a family without partners needs at least two children",
        ));
    }
    for child in &children {
        for &partner in &partners {
            if child.person == partner || is_ancestor(conn, child.person, partner)? {
                return Err(loop_error(&format!(
                    "person {} would become their own ancestor",
                    child.person
                )));
            }
        }
    }
    Ok(())
}

/// Whether `candidate` is a parent, grandparent, … of `person`.
pub(super) fn is_ancestor(conn: &Connection, candidate: i64, person: i64) -> AppResult<bool> {
    let mut seen = HashSet::new();
    let mut queue: VecDeque<i64> = parents_of(conn, person)?.into();
    while let Some(parent) = queue.pop_front() {
        if parent == candidate {
            return Ok(true);
        }
        if seen.insert(parent) {
            queue.extend(parents_of(conn, parent)?);
        }
    }
    Ok(false)
}

struct FamilyRow {
    kind: FamilyKind,
    partners: [Option<i64>; 2],
}

fn family_row(conn: &Connection, id: i64) -> AppResult<Option<FamilyRow>> {
    let row = conn
        .prepare_cached("SELECT kind, partner1_id, partner2_id FROM family WHERE id = ?1")?
        .query_row([id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                [row.get::<_, Option<i64>>(1)?, row.get::<_, Option<i64>>(2)?],
            ))
        })
        .optional()?;
    row.map(|(kind, partners)| {
        Ok(FamilyRow {
            kind: FamilyKind::parse(&kind)?,
            partners,
        })
    })
    .transpose()
}

pub(super) fn partners_of(conn: &Connection, family: i64) -> AppResult<[Option<i64>; 2]> {
    Ok(family_row(conn, family)?
        .ok_or_else(|| family_missing(family))?
        .partners)
}

pub(super) struct ChildRow {
    pub(super) link: i64,
    pub(super) person: i64,
    pub(super) how: ChildLink,
}

/// The children of a family in the order they were added.
pub(super) fn child_rows(conn: &Connection, family: i64) -> AppResult<Vec<ChildRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, person_id, relation1, relation2, inherit1, inherit2 FROM family_child
         WHERE family_id = ?1 ORDER BY id",
    )?;
    let rows = stmt.query_map([family], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, String>(5)?,
        ))
    })?;
    let mut children = Vec::new();
    for row in rows {
        let (link, person, relation1, relation2, inherit1, inherit2) = row?;
        children.push(ChildRow {
            link,
            person,
            how: ChildLink {
                relations: [
                    ChildRelation::parse(&relation1)?,
                    ChildRelation::parse(&relation2)?,
                ],
                inherits: [
                    ClanInherit::parse(&inherit1)?,
                    ClanInherit::parse(&inherit2)?,
                ],
            },
        });
    }
    Ok(children)
}

fn ids(conn: &Connection, sql: &str, person: i64) -> AppResult<Vec<i64>> {
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map([person], |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The families a person is a child in, oldest first.
pub(super) fn families_as_child(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
    ids(
        conn,
        "SELECT family_id FROM family_child WHERE person_id = ?1 ORDER BY family_id",
        person,
    )
}

/// The families a person is a partner in, oldest first.
fn families_as_partner(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
    ids(
        conn,
        "SELECT id FROM family WHERE partner1_id = ?1 OR partner2_id = ?1 ORDER BY id",
        person,
    )
}

/// The partners of every family the person is a child in.
fn parents_of(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
    let mut parents = Vec::new();
    for family in families_as_child(conn, person)? {
        for parent in partners_of(conn, family)?.into_iter().flatten() {
            if !parents.contains(&parent) {
                parents.push(parent);
            }
        }
    }
    Ok(parents)
}

/// Where a birth goes among others: by day and time, those without a time after the
/// timed ones of the day and those without a date last.
pub(super) type BirthOrder = (bool, i64, bool, String);

pub(super) fn birth_order(birth: Option<(i64, Option<String>)>) -> BirthOrder {
    match birth {
        None => (true, 0, true, String::new()),
        Some((day, time)) => (false, day, time.is_none(), time.unwrap_or_default()),
    }
}

/// The sort day and the time of a birth.
type BirthMoment = (i64, Option<String>);

/// Compares a sibling with the person (birth and id) by the key of `sort_by_birth`.
fn sibling_position(
    (sibling_birth, sibling): (Option<BirthMoment>, i64),
    (own_birth, person): (Option<BirthMoment>, i64),
) -> SiblingPosition {
    if sibling_birth.is_none() || own_birth.is_none() {
        SiblingPosition::Unknown
    } else if (birth_order(sibling_birth), sibling) < (birth_order(own_birth), person) {
        SiblingPosition::Older
    } else {
        SiblingPosition::Younger
    }
}

/// The sort day and the time of a person's (first dated) birth.
fn birth_moment(conn: &Connection, person: i64) -> AppResult<Option<BirthMoment>> {
    Ok(conn
        .prepare_cached(
            "SELECT date_sort, time FROM event
             WHERE person_id = ?1 AND kind = 'birth' AND date_sort IS NOT NULL
             ORDER BY date_sort, time IS NULL, time, id LIMIT 1",
        )?
        .query_row([person], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?)
}

/// The sort day of a couple's first dated event.
fn first_event_day(conn: &Connection, family: i64) -> AppResult<Option<i64>> {
    Ok(conn
        .prepare_cached("SELECT min(date_sort) FROM event WHERE family_id = ?1")?
        .query_row([family], |row| row.get(0))?)
}

/// Sorts people by birth; those without a birth date last, by `key.1` (the order added).
pub(super) fn sort_by_birth<T>(
    conn: &Connection,
    items: &mut Vec<T>,
    key: impl Fn(&T) -> (i64, i64),
) -> AppResult<()> {
    let mut keyed = Vec::with_capacity(items.len());
    for item in items.drain(..) {
        let (person, order) = key(&item);
        keyed.push((birth_order(birth_moment(conn, person)?), order, item));
    }
    keyed.sort_by(|(a, first, _), (b, second, _)| (a, first).cmp(&(b, second)));
    items.extend(keyed.into_iter().map(|(_, _, item)| item));
    Ok(())
}

/// The couples of a person by the date of their first event (undated last).
pub(super) fn couples_by_date(conn: &Connection, person: i64) -> AppResult<Vec<i64>> {
    let mut keyed = Vec::new();
    for id in families_as_partner(conn, person)? {
        keyed.push((first_event_day(conn, id)?, id));
    }
    keyed.sort_by_key(|&(day, id)| (day.is_none(), day, id));
    Ok(keyed.into_iter().map(|(_, id)| id).collect())
}

pub(super) fn person_brief(conn: &Connection, id: i64) -> AppResult<PersonBrief> {
    let (sex, living): (String, String) = conn
        .prepare_cached("SELECT sex, living FROM person WHERE id = ?1")?
        .query_row([id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?
        .ok_or_else(|| person_missing(id))?;
    let (birth, death, deceased) = life_of(conn, id, LivingStatus::parse(&living)?)?;
    Ok(PersonBrief {
        id,
        sex: Sex::parse(&sex)?,
        name: main_name(conn, id)?,
        birth_place: birth.as_ref().map(|b| b.place.clone()).unwrap_or_default(),
        birth_time: birth.as_ref().and_then(|b| b.time.clone()),
        birth_registered: birth.as_ref().and_then(|b| b.registered.clone()),
        birth: birth.and_then(|b| b.date),
        death: death.and_then(|d| d.date),
        deceased,
        photo: profile_photo(conn, id)?,
    })
}

fn family_brief(conn: &Connection, id: i64) -> AppResult<FamilyBrief> {
    let row = family_row(conn, id)?.ok_or_else(|| family_missing(id))?;
    let brief = |partner: Option<i64>| partner.map(|p| person_brief(conn, p)).transpose();
    let date = conn
        .prepare_cached(
            "SELECT date FROM event WHERE family_id = ?1 AND date_sort IS NOT NULL
             ORDER BY date_sort, time IS NULL, time, id LIMIT 1",
        )?
        .query_row([id], |row| row.get::<_, Option<String>>(0))
        .optional()?
        .flatten();
    let mut children = child_rows(conn, id)?;
    sort_by_birth(conn, &mut children, |child| (child.person, child.link))?;
    Ok(FamilyBrief {
        id,
        kind: row.kind,
        partner1: brief(row.partners[0])?,
        partner2: brief(row.partners[1])?,
        date: date_from_column(date)?,
        children: children
            .into_iter()
            .map(|child| {
                Ok(ChildBrief {
                    person: person_brief(conn, child.person)?,
                    relation1: child.how.relations[0],
                    relation2: child.how.relations[1],
                })
            })
            .collect::<AppResult<_>>()?,
    })
}

/// "Иван Петров и Мария Петрова", for the undo labels.
pub(super) fn family_subject(conn: &Connection, partners: [Option<i64>; 2]) -> AppResult<String> {
    let names = partners
        .into_iter()
        .flatten()
        .map(|partner| Ok(main_name(conn, partner)?.short()))
        .collect::<AppResult<Vec<_>>>()?;
    Ok(names
        .into_iter()
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>()
        .join(" и "))
}

fn family_missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("family {id} does not exist"),
    )
}

fn loop_error(message: &str) -> AppError {
    AppError::new(ErrorCode::RelationshipLoop, message)
}

fn already_related(message: &str) -> AppError {
    AppError::new(ErrorCode::AlreadyRelated, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, on, year};
    use crate::tree::events::{EventKind, PlaceRef};
    use crate::tree::people::tests::{new_tree, person};

    fn born(given: &str, sex: Sex, birth_year: i32) -> PersonData {
        let mut data = person(given, "");
        data.sex = sex;
        data.events = vec![event(EventKind::Birth, birth_year)];
        data
    }

    fn event(kind: EventKind, in_year: i32) -> EventData {
        EventData {
            date: Some(date(DateKind::Plain, year(in_year))),
            ..EventData::new(kind)
        }
    }

    fn new(data: PersonData) -> RelativeRef {
        RelativeRef::New(Box::new(data))
    }

    fn relative(kind: RelativeKind, person: RelativeRef) -> NewRelative {
        NewRelative {
            kind,
            person,
            family_id: None,
            relation: ChildRelation::Biological,
        }
    }

    fn add(tree: &mut TreeFile, to: i64, kind: RelativeKind, data: PersonData) -> i64 {
        tree.add_relative(to, relative(kind, new(data))).unwrap()
    }

    fn link(tree: &mut TreeFile, to: i64, kind: RelativeKind, existing: i64) -> AppResult<i64> {
        tree.add_relative(to, relative(kind, RelativeRef::Existing(existing)))
    }

    fn given(brief: Option<&PersonBrief>) -> &str {
        brief.map_or("", |brief| brief.name.given.as_str())
    }

    fn children(family: &FamilyBrief) -> Vec<&str> {
        family
            .children
            .iter()
            .map(|c| c.person.name.given.as_str())
            .collect()
    }

    fn count(tree: &TreeFile, table: &str) -> i64 {
        tree.conn
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    /// The couple of `person` with `partner`.
    fn couple(tree: &TreeFile, person: i64, partner: &str) -> FamilyBrief {
        tree.person_family(person)
            .unwrap()
            .couples
            .into_iter()
            .find(|f| {
                given(f.partner2.as_ref()) == partner || given(f.partner1.as_ref()) == partner
            })
            .unwrap()
    }

    fn set_marriage(tree: &mut TreeFile, family: i64, in_year: i32) {
        let mut data = tree.get_family(family).unwrap().data;
        data.events = vec![event(EventKind::CivilMarriage, in_year)];
        tree.update_family(family, data).unwrap();
    }

    #[test]
    fn builds_four_generations_with_a_remarriage_and_an_adoption() {
        let (_dir, mut tree) = new_tree();
        // Generation 1: Георги marries Мария (1888) and, before that, Елена (1885).
        let georgi = tree.create_person(born("Георги", Sex::Male, 1860)).unwrap();
        add(
            &mut tree,
            georgi,
            RelativeKind::Partner,
            born("Мария", Sex::Female, 1865),
        );
        add(
            &mut tree,
            georgi,
            RelativeKind::Partner,
            born("Елена", Sex::Female, 1862),
        );
        let with_maria = couple(&tree, georgi, "Мария").id;
        let with_elena = couple(&tree, georgi, "Елена").id;
        set_marriage(&mut tree, with_maria, 1888);
        set_marriage(&mut tree, with_elena, 1885);

        // Generation 2: Иван (Мария's son) and his half-brother Стоян (Елена's son).
        let mut child = relative(RelativeKind::Child, new(born("Иван", Sex::Male, 1890)));
        child.family_id = Some(with_maria);
        let ivan = tree.add_relative(georgi, child).unwrap();
        let mut child = relative(RelativeKind::Child, new(born("Стоян", Sex::Male, 1886)));
        child.family_id = Some(with_elena);
        let stoyan = tree.add_relative(georgi, child).unwrap();

        // Generation 3: Иван and Пенка adopt Христо (1925) and have Петър (1920).
        add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            born("Пенка", Sex::Female, 1895),
        );
        let mut adopted = relative(RelativeKind::Child, new(born("Христо", Sex::Male, 1925)));
        adopted.relation = ChildRelation::Adopted;
        let hristo = tree.add_relative(ivan, adopted).unwrap();
        let petar = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Петър", Sex::Male, 1920),
        );

        // Generation 4.
        add(
            &mut tree,
            petar,
            RelativeKind::Partner,
            born("Райна", Sex::Female, 1922),
        );
        let dimitar = add(
            &mut tree,
            petar,
            RelativeKind::Child,
            born("Димитър", Sex::Male, 1950),
        );

        // Георги's couples come by marriage date, not in the order they were added.
        let georgis = tree.person_family(georgi).unwrap();
        let partners: Vec<&str> = georgis
            .couples
            .iter()
            .map(|f| given(f.partner2.as_ref()))
            .collect();
        assert_eq!(partners, vec!["Елена", "Мария"]);
        assert_eq!(
            georgis.couples[0].date,
            Some(date(DateKind::Plain, year(1885)))
        );
        assert_eq!(children(&georgis.couples[1]), vec!["Иван"]);

        // Иван: parents Георги and Мария, half-brother Стоян, one couple.
        let ivans = tree.person_family(ivan).unwrap();
        assert_eq!(ivans.parents.len(), 1);
        assert_eq!(given(ivans.parents[0].partner1.as_ref()), "Георги");
        assert_eq!(given(ivans.parents[0].partner2.as_ref()), "Мария");
        assert_eq!(ivans.siblings.len(), 1);
        assert_eq!(ivans.siblings[0].person.id, stoyan);
        assert!(ivans.siblings[0].half);
        // Children by birth, although Христо was added first; Христо is adopted.
        assert_eq!(children(&ivans.couples[0]), vec!["Петър", "Христо"]);
        let hristo_link = &ivans.couples[0].children[1];
        assert_eq!(
            [hristo_link.relation1, hristo_link.relation2],
            [ChildRelation::Adopted, ChildRelation::Adopted]
        );
        assert_eq!(
            hristo_link.person.birth,
            Some(date(DateKind::Plain, year(1925)))
        );

        // Петър and Христо are (full) siblings in the same family.
        let petars = tree.person_family(petar).unwrap();
        assert_eq!(petars.siblings.len(), 1);
        assert_eq!(petars.siblings[0].person.id, hristo);
        assert!(!petars.siblings[0].half);

        assert!(is_ancestor(&tree.conn, georgi, dimitar).unwrap());
        assert!(!is_ancestor(&tree.conn, dimitar, georgi).unwrap());
        assert!(!is_ancestor(&tree.conn, stoyan, dimitar).unwrap());
        assert_eq!(tree.history_state().undo.unwrap().action, Action::AddChild);
    }

    #[test]
    fn father_and_mother_share_a_family_and_adoptive_parents_get_their_own() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Петров")).unwrap();
        let petar = add(
            &mut tree,
            ivan,
            RelativeKind::Father,
            person("Петър", "Петров"),
        );
        add(
            &mut tree,
            ivan,
            RelativeKind::Mother,
            person("Мария", "Петрова"),
        );

        let parents = tree.person_family(ivan).unwrap().parents;
        assert_eq!(parents.len(), 1);
        assert_eq!(given(parents[0].partner1.as_ref()), "Петър");
        assert_eq!(given(parents[0].partner2.as_ref()), "Мария");
        assert_eq!(parents[0].kind, FamilyKind::Unknown);
        assert_eq!(
            tree.history_state().undo.unwrap(),
            ChangeLabel::new(Action::AddMother, "Мария Петрова")
        );

        let mut adoptive = relative(RelativeKind::Father, new(person("Стоян", "")));
        adoptive.relation = ChildRelation::Adopted;
        tree.add_relative(ivan, adoptive).unwrap();
        let parents = tree.person_family(ivan).unwrap().parents;
        assert_eq!(parents.len(), 2);
        assert_eq!(given(parents[1].partner1.as_ref()), "Стоян");
        assert_eq!(parents[1].children[0].relation1, ChildRelation::Adopted);

        let error = link(&mut tree, ivan, RelativeKind::Father, petar).unwrap_err();
        assert_eq!(error.code, ErrorCode::AlreadyRelated);
    }

    #[test]
    fn a_child_goes_into_the_right_couple() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "")).unwrap();
        // No couple yet: a family with only Иван.
        add(&mut tree, ivan, RelativeKind::Child, person("Петър", ""));
        let couples = tree.person_family(ivan).unwrap().couples;
        assert_eq!(couples.len(), 1);
        assert_eq!(couples[0].partner2, None);
        assert_eq!(children(&couples[0]), vec!["Петър"]);

        // Two couples: the child needs a choice.
        add(&mut tree, ivan, RelativeKind::Partner, person("Мария", ""));
        let error = tree
            .add_relative(
                ivan,
                relative(RelativeKind::Child, new(person("Георги", ""))),
            )
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
        let with_maria = couple(&tree, ivan, "Мария").id;
        let mut child = relative(RelativeKind::Child, new(person("Георги", "")));
        child.family_id = Some(with_maria);
        tree.add_relative(ivan, child).unwrap();
        assert_eq!(children(&couple(&tree, ivan, "Мария")), vec!["Георги"]);

        // A couple of somebody else is refused.
        let other = tree.create_person(person("Стоян", "")).unwrap();
        add(&mut tree, other, RelativeKind::Partner, person("Елена", ""));
        let elenas = couple(&tree, other, "Елена").id;
        let mut child = relative(RelativeKind::Child, new(person("Никола", "")));
        child.family_id = Some(elenas);
        assert_eq!(
            tree.add_relative(ivan, child).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }

    #[test]
    fn siblings_without_known_parents_share_a_family_that_parents_can_join() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "")).unwrap();
        let maria = add(&mut tree, ivan, RelativeKind::Sibling, person("Мария", ""));
        let marias = tree.person_family(maria).unwrap();
        assert_eq!(marias.siblings[0].person.id, ivan);
        assert_eq!(marias.parents[0].partner1, None);

        // A father added later is the father of both.
        add(&mut tree, ivan, RelativeKind::Father, person("Петър", ""));
        let marias = tree.person_family(maria).unwrap();
        assert_eq!(given(marias.parents[0].partner1.as_ref()), "Петър");
        assert_eq!(count(&tree, "family"), 1);
    }

    #[test]
    fn refuses_loops_and_double_couples() {
        let (_dir, mut tree) = new_tree();
        let georgi = tree.create_person(person("Георги", "")).unwrap();
        let ivan = add(&mut tree, georgi, RelativeKind::Child, person("Иван", ""));
        let petar = add(&mut tree, ivan, RelativeKind::Child, person("Петър", ""));
        let families = count(&tree, "family");

        let code = |result: AppResult<i64>| result.unwrap_err().code;
        assert_eq!(
            code(link(&mut tree, georgi, RelativeKind::Father, petar)),
            ErrorCode::RelationshipLoop
        );
        assert_eq!(
            code(link(&mut tree, petar, RelativeKind::Child, georgi)),
            ErrorCode::RelationshipLoop
        );
        assert_eq!(
            code(link(&mut tree, ivan, RelativeKind::Sibling, ivan)),
            ErrorCode::RelationshipLoop
        );
        assert_eq!(count(&tree, "family"), families, "nothing was changed");

        let maria = add(&mut tree, ivan, RelativeKind::Partner, person("Мария", ""));
        assert_eq!(
            code(link(&mut tree, ivan, RelativeKind::Partner, maria)),
            ErrorCode::AlreadyRelated
        );
        assert_eq!(
            code(link(&mut tree, maria, RelativeKind::Partner, ivan)),
            ErrorCode::AlreadyRelated
        );
    }

    #[test]
    fn the_family_form_changes_partners_type_events_and_children() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1890)).unwrap();
        add(
            &mut tree,
            ivan,
            RelativeKind::Partner,
            born("Мария", Sex::Female, 1892),
        );
        add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Петър", Sex::Male, 1920),
        );
        let stoyan = tree.create_person(born("Стоян", Sex::Male, 1915)).unwrap();
        let family = couple(&tree, ivan, "Мария").id;
        let before = tree.get_family(family).unwrap();

        let mut data = before.data.clone();
        data.kind = FamilyKind::CivilUnion;
        let mut wedding = event(EventKind::ChurchMarriage, 1914);
        wedding.place = Some(PlaceRef::New("София".into()));
        data.events = vec![wedding];
        data.children[0].relation2 = ChildRelation::Step;
        data.children.push(ChildData {
            person_id: stoyan,
            relation1: ChildRelation::Biological,
            relation2: ChildRelation::Step,
            inherit1: ClanInherit::Auto,
            inherit2: ClanInherit::Auto,
        });
        tree.update_family(family, data).unwrap();

        let after = tree.get_family(family).unwrap();
        assert_eq!(after.data.kind, FamilyKind::CivilUnion);
        assert_eq!(after.data.events.len(), 1);
        // By birth: Стоян (1915) before Петър (1920).
        let kids: Vec<i64> = after.data.children.iter().map(|c| c.person_id).collect();
        assert_eq!(kids[0], stoyan);
        assert_eq!(after.data.children[1].relation2, ChildRelation::Step);
        assert_eq!(
            tree.history_state().undo.unwrap(),
            ChangeLabel::new(Action::EditFamily, "Иван и Мария")
        );
        // The wedding place shows the couple.
        let sofia = tree.list_places().unwrap()[0].id;
        let usage = tree.get_place(sofia).unwrap().usage;
        let names: Vec<&str> = usage[0].names.iter().map(|n| n.given.as_str()).collect();
        assert_eq!(names, vec!["Иван", "Мария"]);
        assert_eq!(usage[0].family_id, Some(family));

        tree.undo().unwrap();
        assert_eq!(tree.get_family(family).unwrap(), before);
        tree.redo().unwrap();
        assert_eq!(tree.get_family(family).unwrap(), after);
    }

    #[test]
    fn the_family_form_refuses_what_makes_no_sense() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "")).unwrap();
        let petar = add(&mut tree, ivan, RelativeKind::Child, person("Петър", ""));
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let saved = tree.get_family(family).unwrap().data;
        let code = |tree: &mut TreeFile, data: FamilyData| {
            tree.update_family(family, data).unwrap_err().code
        };

        let mut birth_of_a_couple = saved.clone();
        birth_of_a_couple.events = vec![event(EventKind::Birth, 1900)];
        assert_eq!(code(&mut tree, birth_of_a_couple), ErrorCode::InvalidInput);

        let mut nobody = saved.clone();
        nobody.partner1 = None;
        assert_eq!(code(&mut tree, nobody), ErrorCode::InvalidInput);

        let mut own_parent = saved.clone();
        own_parent.partner2 = Some(petar);
        assert_eq!(code(&mut tree, own_parent), ErrorCode::RelationshipLoop);

        let mut twice = saved.clone();
        twice.children.push(saved.children[0].clone());
        assert_eq!(code(&mut tree, twice), ErrorCode::InvalidInput);

        let mut same = saved.clone();
        same.partner2 = Some(ivan);
        assert_eq!(code(&mut tree, same), ErrorCode::InvalidInput);

        let mut ghost = saved.clone();
        ghost.partner2 = Some(999);
        assert_eq!(code(&mut tree, ghost), ErrorCode::RecordNotFound);

        assert_eq!(tree.get_family(family).unwrap().data, saved);
    }

    #[test]
    fn deleting_a_couple_keeps_the_people() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "")).unwrap();
        add(&mut tree, ivan, RelativeKind::Partner, person("Мария", ""));
        add(&mut tree, ivan, RelativeKind::Child, person("Петър", ""));
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let mut data = tree.get_family(family).unwrap().data;
        data.events = vec![event(EventKind::Divorce, 1930)];
        tree.update_family(family, data).unwrap();
        let before = tree.get_family(family).unwrap();

        tree.delete_family(family).unwrap();
        assert_eq!(count(&tree, "family"), 0);
        assert_eq!(count(&tree, "family_child"), 0);
        assert_eq!(count(&tree, "event"), 0);
        assert_eq!(tree.list_people().unwrap().len(), 3);

        tree.undo().unwrap();
        assert_eq!(tree.get_family(family).unwrap(), before);
    }

    #[test]
    fn deleting_a_person_takes_them_out_of_their_families() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "")).unwrap();
        let maria = add(&mut tree, ivan, RelativeKind::Partner, person("Мария", ""));
        let petar = add(&mut tree, ivan, RelativeKind::Child, person("Петър", ""));
        let family = tree.person_family(ivan).unwrap().couples[0].id;
        let before = tree.get_family(family).unwrap();

        tree.delete_person(ivan).unwrap();
        let after = tree.get_family(family).unwrap();
        assert_eq!(
            (after.data.partner1, after.data.partner2),
            (None, Some(maria))
        );

        // Without partners and with one child, the family goes away.
        tree.delete_person(maria).unwrap();
        assert_eq!(count(&tree, "family"), 0);
        assert!(tree.person_family(petar).unwrap().parents.is_empty());

        tree.undo().unwrap();
        tree.undo().unwrap();
        assert_eq!(tree.get_family(family).unwrap(), before);
    }

    #[test]
    fn reads_the_json_the_ui_sends() {
        let new: NewRelative = serde_json::from_str(
            r#"{"kind":"father","relation":"adopted","familyId":null,
                "person":{"new":{"sex":"male","living":"auto","name":{"given":"Петър"},
                                 "otherNames":[],"events":[]}}}"#,
        )
        .unwrap();
        assert_eq!(new.kind, RelativeKind::Father);
        assert_eq!(new.relation, ChildRelation::Adopted);
        assert!(matches!(new.person, RelativeRef::New(ref data) if data.name.given == "Петър"));

        let existing: NewRelative =
            serde_json::from_str(r#"{"kind":"child","familyId":4,"person":{"existing":3}}"#)
                .unwrap();
        assert_eq!(existing.person, RelativeRef::Existing(3));
        assert_eq!(existing.family_id, Some(4));
        assert_eq!(existing.relation, ChildRelation::Biological);

        let family: FamilyData = serde_json::from_str(
            r#"{"kind":"civil_union","partner1":1,"partner2":null,"events":[],
                "children":[{"personId":5,"relation1":"step","relation2":"unknown"}]}"#,
        )
        .unwrap();
        assert_eq!(family.kind, FamilyKind::CivilUnion);
        assert_eq!(family.children[0].relation1, ChildRelation::Step);
    }

    #[test]
    fn person_family_describes_the_person_for_the_family_view() {
        let (_dir, mut tree) = new_tree();
        let mut ivan = born("Иван", Sex::Male, 1890);
        ivan.events[0].place = Some(PlaceRef::New("с. Баня, България".into()));
        ivan.events.push(event(EventKind::Death, 1950));
        let ivan = tree.create_person(ivan).unwrap();
        let son = add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Петър", Sex::Male, 2000),
        );

        let family = tree.person_family(ivan).unwrap();
        assert_eq!(family.person.id, ivan);
        assert_eq!(family.person.birth_place, "Баня, България");
        assert!(family.person.deceased);
        assert_eq!(family.person.photo, None);
        assert_eq!(family.person.birth, Some(date(DateKind::Plain, year(1890))));
        assert_eq!(family.person.death, Some(date(DateKind::Plain, year(1950))));

        let son = &tree.person_family(son).unwrap();
        assert!(!son.person.deceased);
        assert_eq!(son.person.birth_place, "");
        let father = son.parents[0].partner1.as_ref().unwrap();
        assert!(father.deceased);
        assert_eq!(father.birth_place, "Баня, България");
    }

    #[test]
    fn a_brief_tells_the_time_and_the_registration_of_the_birth() {
        let (_dir, mut tree) = new_tree();
        let march = |day| {
            let mut value = year(1890);
            (value.month, value.day) = (Some(3), Some(day));
            date(DateKind::Plain, value)
        };
        let mut ivan = born("Иван", Sex::Male, 1890);
        ivan.events[0].date = Some(march(5));
        ivan.events[0].time = Some("14:30".into());
        ivan.events[0].registered = Some(march(9));
        let ivan = tree.create_person(ivan).unwrap();
        let mut son = born("Петър", Sex::Male, 1920);
        son.events[0].date = None;
        son.events[0].registered = Some(date(DateKind::Plain, year(1921)));
        let son = add(&mut tree, ivan, RelativeKind::Child, son);

        let one = tree.person_family(ivan).unwrap().person;
        assert_eq!(one.birth, Some(march(5)));
        assert_eq!(one.birth_time.as_deref(), Some("14:30"));
        assert_eq!(one.birth_registered, Some(march(9)));
        let other = tree.person_family(son).unwrap().person;
        assert_eq!((other.birth, other.birth_time), (None, None));
        let registered = Some(date(DateKind::Plain, year(1921)));
        assert_eq!(other.birth_registered, registered);

        // The same when everybody is read at once.
        let all = super::super::people::all_briefs(&tree.conn).unwrap();
        assert_eq!(all[&ivan], one);
        assert_eq!(all[&son].birth_registered, registered);
    }

    #[test]
    fn the_main_person_is_chosen_undone_and_dropped_with_the_person() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1890)).unwrap();
        assert_eq!(tree.main_person().unwrap(), None);

        tree.set_main_person(Some(ivan)).unwrap();
        assert_eq!(tree.main_person().unwrap(), Some(ivan));
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::SetMainPerson, "Иван"))
        );
        tree.undo().unwrap();
        assert_eq!(tree.main_person().unwrap(), None);
        tree.redo().unwrap();

        let error = tree.set_main_person(Some(999)).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);

        tree.delete_person(ivan).unwrap();
        assert_eq!(tree.main_person().unwrap(), None);
        tree.undo().unwrap();
        assert_eq!(tree.main_person().unwrap(), Some(ivan));
    }

    #[test]
    fn the_tree_note_is_saved_as_one_step_and_checked() {
        let (_dir, mut tree) = new_tree();
        assert_eq!(tree.tree_note().unwrap(), "");
        tree.set_tree_note("  <p>Родът на Желеви</p>\n").unwrap();
        assert_eq!(tree.tree_note().unwrap(), "<p>Родът на Желеви</p>");
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::EditTreeNote, ""))
        );
        // The same text again is no change.
        tree.set_tree_note("<p>Родът на Желеви</p>").unwrap();
        tree.undo().unwrap();
        assert_eq!(tree.tree_note().unwrap(), "");
        assert_eq!(tree.history_state().undo, None);
        tree.redo().unwrap();
        assert_eq!(tree.tree_note().unwrap(), "<p>Родът на Желеви</p>");

        let long = "я".repeat(crate::tree::sources::MAX_NOTE_CHARS + 1);
        let error = tree.set_tree_note(&long).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
    }

    #[test]
    fn a_partner_can_fill_the_empty_place_of_a_couple() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(born("Иван", Sex::Male, 1890)).unwrap();
        // A child first: Иван is alone in the couple with the child.
        add(
            &mut tree,
            ivan,
            RelativeKind::Child,
            born("Петър", Sex::Male, 1920),
        );
        let couple = tree.person_family(ivan).unwrap().couples[0].id;
        let mut wife = relative(RelativeKind::Partner, new(born("Мария", Sex::Female, 1895)));
        wife.family_id = Some(couple);
        let maria = tree.add_relative(ivan, wife).unwrap();

        let couples = tree.person_family(ivan).unwrap().couples;
        assert_eq!(couples.len(), 1, "no new couple");
        assert_eq!(couples[0].partner2.as_ref().unwrap().id, maria);
        assert_eq!(children(&couples[0]), vec!["Петър"]);

        // A full couple has no empty place.
        let mut third = relative(RelativeKind::Partner, new(born("Елена", Sex::Female, 1900)));
        third.family_id = Some(couple);
        let error = tree.add_relative(ivan, third).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
        // Somebody else's couple cannot be filled.
        let other = tree.create_person(born("Георги", Sex::Male, 1880)).unwrap();
        let mut stranger = relative(RelativeKind::Partner, new(born("Вера", Sex::Female, 1885)));
        stranger.family_id = Some(couple);
        let error = tree.add_relative(other, stranger).unwrap_err();
        assert_eq!(error.code, ErrorCode::RecordNotFound);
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
        for (given, time) in [
            ("Без час", None),
            ("Втори", Some("14:45")),
            ("Първи", Some("09:30")),
            ("Също без час", None),
        ] {
            add(&mut tree, ivan, RelativeKind::Child, born_at(given, time));
        }
        let family = tree.person_family(ivan).unwrap();
        assert_eq!(
            children(&family.couples[0]),
            vec!["Първи", "Втори", "Без час", "Също без час"]
        );

        // Seen from one of them, the others are older or younger in the same order.
        let untimed = family.couples[0].children[2].person.id;
        assert_eq!(
            siblings(&tree, untimed),
            named(&[
                ("Първи", SiblingPosition::Older),
                ("Втори", SiblingPosition::Older),
                ("Също без час", SiblingPosition::Younger),
            ])
        );
    }

    fn siblings(tree: &TreeFile, person: i64) -> Vec<(String, SiblingPosition)> {
        tree.person_family(person)
            .unwrap()
            .siblings
            .into_iter()
            .map(|s| (s.person.name.given, s.position))
            .collect()
    }

    fn named(rows: &[(&str, SiblingPosition)]) -> Vec<(String, SiblingPosition)> {
        rows.iter().map(|&(name, at)| (name.into(), at)).collect()
    }

    #[test]
    fn siblings_are_older_younger_or_of_unknown_position() {
        use SiblingPosition::{Older, Unknown, Younger};
        let (_dir, mut tree) = new_tree();
        let father = tree.create_person(born("Георги", Sex::Male, 1860)).unwrap();
        let mut ids = Vec::new();
        for data in [
            born("Иван", Sex::Male, 1890),
            person("Без дата", ""),
            born("Петър", Sex::Male, 1893),
            born("Мария", Sex::Female, 1887),
        ] {
            ids.push(add(&mut tree, father, RelativeKind::Child, data));
        }

        assert_eq!(
            siblings(&tree, ids[0]),
            named(&[("Мария", Older), ("Петър", Younger), ("Без дата", Unknown)])
        );
        // Without a birth date of the person nobody is older or younger.
        assert_eq!(
            siblings(&tree, ids[1]),
            named(&[("Мария", Unknown), ("Иван", Unknown), ("Петър", Unknown)])
        );
    }
}
