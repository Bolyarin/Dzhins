//! Other relations between people (spec 5.7): godparents, kums, witnesses… Kept as
//! GEDCOM keeps them (`ASSO`): with the person, the role saying what the associate is
//! to them. The other direction is shown, not stored.

use super::dates::{DateValue, date_from_column};
use super::events::EventKind;
use super::families::{PersonBrief, person_brief};
use super::history::{Action, ChangeLabel, Edit};
use super::people::{MAX_FIELD_CHARS, main_name, person_exists, person_missing};
use super::{TreeFile, trimmed_text};
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

text_enum!(
    /// What the associate is to the person.
    AssociationRole {
        Godparent = "godparent",
        Kum = "kum",
        Witness = "witness",
        Guardian = "guardian",
        Friend = "friend",
        Other = "other",
    }
);

/// A relation as the form sends it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssociationData {
    pub person_id: i64,
    pub associate_id: i64,
    pub role: AssociationRole,
    /// The user's own role, for `Other`.
    #[serde(default)]
    pub custom_role: String,
    /// An event of the person or of one of their couples.
    #[serde(default)]
    pub event_id: Option<i64>,
}

/// The event a relation is about, described.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssociationEvent {
    pub id: i64,
    pub kind: EventKind,
    pub custom_kind: String,
    pub date: Option<DateValue>,
}

/// A relation as the profile shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Association {
    pub id: i64,
    #[serde(flatten)]
    pub data: AssociationData,
    pub person: PersonBrief,
    pub associate: PersonBrief,
    pub event: Option<AssociationEvent>,
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

fn missing(id: i64) -> AppError {
    AppError::new(
        ErrorCode::RecordNotFound,
        format!("relation {id} does not exist"),
    )
}

/// Checks a relation and trims its role: both people exist and differ, the event is
/// one of the person's or of their couples'.
fn cleaned(conn: &Connection, data: AssociationData) -> AppResult<AssociationData> {
    for id in [data.person_id, data.associate_id] {
        if !person_exists(conn, id)? {
            return Err(person_missing(id));
        }
    }
    if data.person_id == data.associate_id {
        return Err(invalid("a person cannot be related to themselves this way"));
    }
    if let Some(event) = data.event_id {
        let theirs: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM event WHERE id = ?1 AND (person_id = ?2
                 OR family_id IN (SELECT id FROM family
                                  WHERE partner1_id = ?2 OR partner2_id = ?2)))",
            [event, data.person_id],
            |row| row.get(0),
        )?;
        if !theirs {
            return Err(invalid("the event is not the person's"));
        }
    }
    let custom_role = if data.role == AssociationRole::Other {
        trimmed_text(&data.custom_role, MAX_FIELD_CHARS, "role")?
    } else {
        String::new()
    };
    Ok(AssociationData {
        custom_role,
        ..data
    })
}

fn values(data: &AssociationData) -> [(&'static str, Value); 5] {
    [
        ("person_id", data.person_id.into()),
        ("associate_id", data.associate_id.into()),
        ("role", data.role.into()),
        ("custom_role", Value::Text(data.custom_role.clone())),
        (
            "event_id",
            data.event_id.map_or(Value::Null, Value::Integer),
        ),
    ]
}

fn association_row(conn: &Connection, id: i64) -> AppResult<Option<AssociationData>> {
    conn.prepare_cached(
        "SELECT person_id, associate_id, role, custom_role, event_id
         FROM association WHERE id = ?1",
    )?
    .query_row([id], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, Option<i64>>(4)?,
        ))
    })
    .optional()?
    .map(|(person_id, associate_id, role, custom_role, event_id)| {
        Ok(AssociationData {
            person_id,
            associate_id,
            role: AssociationRole::parse(&role)?,
            custom_role,
            event_id,
        })
    })
    .transpose()
}

fn describe_event(conn: &Connection, id: i64) -> AppResult<Option<AssociationEvent>> {
    conn.prepare_cached("SELECT kind, custom_kind, date FROM event WHERE id = ?1")?
        .query_row([id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .optional()?
        .map(|(kind, custom_kind, date)| {
            Ok(AssociationEvent {
                id,
                kind: EventKind::parse(&kind)?,
                custom_kind,
                date: date_from_column(date)?,
            })
        })
        .transpose()
}

/// Takes all the relations of a person, both ways (when the person is deleted).
pub(super) fn remove_associations(edit: &mut Edit<'_>, person: i64) -> AppResult<()> {
    let ids: Vec<i64> = edit
        .conn()
        .prepare_cached(
            "SELECT id FROM association WHERE person_id = ?1 OR associate_id = ?1 ORDER BY id",
        )?
        .query_map([person], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids {
        edit.delete("association", id)?;
    }
    Ok(())
}

/// Keeps the relations about an event that is deleted, without the event.
pub(super) fn forget_event(edit: &mut Edit<'_>, event: i64) -> AppResult<()> {
    let ids: Vec<i64> = edit
        .conn()
        .prepare_cached("SELECT id FROM association WHERE event_id = ?1 ORDER BY id")?
        .query_map([event], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids {
        edit.update("association", id, &[("event_id", Value::Null)])?;
    }
    Ok(())
}

impl TreeFile {
    /// The relations of a person (spec 5.7, 6.6): their own first (by role), then the
    /// ones where they are the associate.
    pub fn associations(&self, person: i64) -> AppResult<Vec<Association>> {
        if !person_exists(&self.conn, person)? {
            return Err(person_missing(person));
        }
        let ids: Vec<i64> = self
            .conn
            .prepare_cached(
                "SELECT id FROM association WHERE person_id = ?1 OR associate_id = ?1
                 ORDER BY person_id <> ?1, id",
            )?
            .query_map([person], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        ids.into_iter()
            .map(|id| {
                let data = association_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
                Ok(Association {
                    id,
                    person: person_brief(&self.conn, data.person_id)?,
                    associate: person_brief(&self.conn, data.associate_id)?,
                    event: match data.event_id {
                        Some(event) => describe_event(&self.conn, event)?,
                        None => None,
                    },
                    data,
                })
            })
            .collect()
    }

    pub fn add_association(&mut self, data: AssociationData) -> AppResult<i64> {
        let data = cleaned(&self.conn, data)?;
        let subject = main_name(&self.conn, data.person_id)?.short();
        self.edit(ChangeLabel::new(Action::AddAssociation, subject), |edit| {
            edit.insert("association", &values(&data))
        })
    }

    pub fn update_association(&mut self, id: i64, data: AssociationData) -> AppResult<()> {
        let old = association_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
        let data = cleaned(&self.conn, data)?;
        if data == old {
            return Ok(());
        }
        let subject = main_name(&self.conn, data.person_id)?.short();
        self.edit(ChangeLabel::new(Action::EditAssociation, subject), |edit| {
            edit.update("association", id, &values(&data))
        })
    }

    pub fn delete_association(&mut self, id: i64) -> AppResult<()> {
        let old = association_row(&self.conn, id)?.ok_or_else(|| missing(id))?;
        let subject = main_name(&self.conn, old.person_id)?.short();
        self.edit(
            ChangeLabel::new(Action::DeleteAssociation, subject),
            |edit| edit.delete("association", id),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::dates::DateKind;
    use crate::tree::dates::tests::{date, year};
    use crate::tree::events::EventData;
    use crate::tree::people::tests::{new_tree, person};

    fn data(person_id: i64, associate_id: i64, role: AssociationRole) -> AssociationData {
        AssociationData {
            person_id,
            associate_id,
            role,
            custom_role: "  ignored ".into(),
            event_id: None,
        }
    }

    #[test]
    fn relations_are_kept_with_the_person_and_shown_both_ways() {
        let (_dir, mut tree) = new_tree();
        let mut ivan_data = person("Иван", "Иванов");
        ivan_data.events.push(EventData {
            id: None,
            kind: EventKind::Baptism,
            custom_kind: String::new(),
            date: Some(date(DateKind::Plain, year(1890))),
            place: None,
            description: String::new(),
            note: String::new(),
            citations: Vec::new(),
        });
        let ivan = tree.create_person(ivan_data).unwrap();
        let petar = tree.create_person(person("Петър", "Петров")).unwrap();
        let baptism = tree.get_person(ivan).unwrap().data.events[0].id.unwrap();

        let mut godparent = data(ivan, petar, AssociationRole::Godparent);
        godparent.event_id = Some(baptism);
        let id = tree.add_association(godparent).unwrap();
        let mut friend = data(petar, ivan, AssociationRole::Other);
        friend.custom_role = "  съсед ".into();
        tree.add_association(friend).unwrap();
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddAssociation, "Петър Петров"))
        );

        let of_ivan = tree.associations(ivan).unwrap();
        assert_eq!(of_ivan.len(), 2);
        assert_eq!(of_ivan[0].data.person_id, ivan, "his own first");
        assert_eq!(of_ivan[0].associate.name.given, "Петър");
        assert_eq!(of_ivan[0].data.custom_role, "", "only 'other' keeps a role");
        assert_eq!(of_ivan[0].event.as_ref().unwrap().kind, EventKind::Baptism);
        assert_eq!(of_ivan[1].data.custom_role, "съсед");
        assert_eq!(tree.associations(petar).unwrap()[0].data.person_id, petar);

        // Changing to the same is not a change; a deleted event leaves the relation.
        tree.update_association(id, tree.associations(ivan).unwrap()[0].data.clone())
            .unwrap();
        assert_eq!(
            tree.history_state().undo,
            Some(ChangeLabel::new(Action::AddAssociation, "Петър Петров"))
        );
        let mut without_events = tree.get_person(ivan).unwrap().data;
        without_events.events.clear();
        tree.update_person(ivan, without_events).unwrap();
        assert!(tree.associations(ivan).unwrap()[0].event.is_none());
        tree.undo().unwrap();
        assert!(tree.associations(ivan).unwrap()[0].event.is_some());

        // Deleting a person takes their relations both ways.
        tree.delete_person(petar).unwrap();
        assert!(tree.associations(ivan).unwrap().is_empty());
        tree.undo().unwrap();
        assert_eq!(tree.associations(ivan).unwrap().len(), 2);

        tree.delete_association(id).unwrap();
        assert_eq!(tree.associations(ivan).unwrap().len(), 1);
    }

    #[test]
    fn a_relation_needs_two_people_and_an_event_of_the_person() {
        let (_dir, mut tree) = new_tree();
        let ivan = tree.create_person(person("Иван", "Иванов")).unwrap();
        let mut maria_data = person("Мария", "Иванова");
        maria_data.events.push(EventData {
            id: None,
            kind: EventKind::Birth,
            custom_kind: String::new(),
            date: None,
            place: None,
            description: String::new(),
            note: String::new(),
            citations: Vec::new(),
        });
        let maria = tree.create_person(maria_data).unwrap();
        let her_birth = tree.get_person(maria).unwrap().data.events[0].id.unwrap();

        let code = |tree: &mut TreeFile, data| tree.add_association(data).unwrap_err().code;
        assert_eq!(
            code(&mut tree, data(ivan, ivan, AssociationRole::Friend)),
            ErrorCode::InvalidInput
        );
        assert_eq!(
            code(&mut tree, data(ivan, 999, AssociationRole::Friend)),
            ErrorCode::RecordNotFound
        );
        let mut other_event = data(ivan, maria, AssociationRole::Witness);
        other_event.event_id = Some(her_birth);
        assert_eq!(code(&mut tree, other_event), ErrorCode::InvalidInput);
        assert_eq!(
            tree.delete_association(5).unwrap_err().code,
            ErrorCode::RecordNotFound
        );
    }
}
