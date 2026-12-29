//! Schema versions and migrations of a tree file.
//!
//! The schema version lives in SQLite's `PRAGMA user_version`. A new file starts at 0
//! and gets every migration in order. Each migration runs in its own transaction
//! together with the version bump, so a failed migration leaves the file untouched.
//! A file with a higher version than this app knows is refused (made by a newer Dzhins).

use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::Connection;

#[derive(Clone, Copy)]
pub struct Migration {
    pub version: u32,
    pub sql: &'static str,
}

/// All migrations, in order. Never edit a released migration: add a new one instead.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        sql: include_str!("migrations/0001_tree_meta.sql"),
    },
    Migration {
        version: 2,
        sql: include_str!("migrations/0002_people.sql"),
    },
    Migration {
        version: 3,
        sql: include_str!("migrations/0003_events_places.sql"),
    },
    Migration {
        version: 4,
        sql: include_str!("migrations/0004_families.sql"),
    },
    Migration {
        version: 5,
        sql: include_str!("migrations/0005_sources_notes.sql"),
    },
    Migration {
        version: 6,
        sql: include_str!("migrations/0006_media.sql"),
    },
    Migration {
        version: 7,
        sql: include_str!("migrations/0007_tree_settings.sql"),
    },
    Migration {
        version: 8,
        sql: include_str!("migrations/0008_tree_note.sql"),
    },
    Migration {
        version: 9,
        sql: include_str!("migrations/0009_photo_tags.sql"),
    },
    Migration {
        version: 10,
        sql: include_str!("migrations/0010_associations_labels.sql"),
    },
    Migration {
        version: 11,
        sql: include_str!("migrations/0011_dismissed_issues.sql"),
    },
    Migration {
        version: 12,
        sql: include_str!("migrations/0012_not_duplicates.sql"),
    },
    Migration {
        version: 13,
        sql: include_str!("migrations/0013_tasks.sql"),
    },
    Migration {
        version: 14,
        sql: include_str!("migrations/0014_event_details.sql"),
    },
    Migration {
        version: 15,
        sql: include_str!("migrations/0015_clans.sql"),
    },
];

/// The schema version that this build of the app writes.
pub fn latest_version(migrations: &[Migration]) -> u32 {
    migrations.last().map_or(0, |m| m.version)
}

pub fn schema_version(conn: &Connection) -> AppResult<u32> {
    Ok(conn.pragma_query_value(None, "user_version", |row| row.get(0))?)
}

/// Brings the schema up to the latest version. Returns the version the file had before.
pub fn migrate(conn: &mut Connection, migrations: &[Migration]) -> AppResult<u32> {
    let before = schema_version(conn)?;
    let latest = latest_version(migrations);
    if before > latest {
        return Err(AppError::new(
            ErrorCode::TooNew,
            format!("schema version {before} is newer than the supported {latest}"),
        ));
    }

    for migration in migrations.iter().filter(|m| m.version > before) {
        let tx = conn.transaction()?;
        tx.execute_batch(migration.sql).map_err(|error| {
            AppError::new(
                ErrorCode::Database,
                format!("migration {} failed: {error}", migration.version),
            )
        })?;
        tx.pragma_update(None, "user_version", migration.version)?;
        tx.commit()?;
    }
    Ok(before)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO: &[Migration] = &[
        Migration {
            version: 1,
            sql: "CREATE TABLE a (x INTEGER);",
        },
        Migration {
            version: 2,
            sql: "CREATE TABLE b (y INTEGER);",
        },
    ];

    fn table_exists(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = ?1",
            [name],
            |row| row.get::<_, i64>(0),
        )
        .unwrap()
            == 1
    }

    #[test]
    fn real_migrations_are_numbered_from_one_without_gaps() {
        for (index, migration) in MIGRATIONS.iter().enumerate() {
            assert_eq!(migration.version as usize, index + 1);
        }
    }

    #[test]
    fn real_migrations_apply_to_an_empty_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, MIGRATIONS).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version(MIGRATIONS));
        assert!(table_exists(&conn, "tree_meta"));
        assert!(table_exists(&conn, "person"));
        assert!(table_exists(&conn, "person_name"));
    }

    #[test]
    fn a_version_1_file_gets_the_people_tables() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..1]).unwrap();
        conn.execute("INSERT INTO tree_meta (key, value) VALUES ('k', 'v')", [])
            .unwrap();

        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 1);
        assert!(table_exists(&conn, "person"));
        let kept: String = conn
            .query_row("SELECT value FROM tree_meta WHERE key = 'k'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(kept, "v");
    }

    #[test]
    fn a_version_2_file_gets_events_places_and_dated_names() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..2]).unwrap();
        conn.execute_batch(
            "INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0);
             INSERT INTO person_name (person_id, kind, given) VALUES (1, 'main', 'Иван');",
        )
        .unwrap();

        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 2);
        for table in ["place", "place_name", "event"] {
            assert!(table_exists(&conn, table), "{table}");
        }
        let (given, date): (String, Option<String>) = conn
            .query_row(
                "SELECT given, date FROM person_name WHERE person_id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((given.as_str(), date), ("Иван", None));
    }

    #[test]
    fn a_version_3_file_keeps_its_events_and_gets_families() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..3]).unwrap();
        conn.execute_batch(
            "INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0);
             INSERT INTO event (id, person_id, kind, date_sort) VALUES (7, 1, 'birth', 2400000);",
        )
        .unwrap();

        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 3);
        assert!(table_exists(&conn, "family"));
        assert!(table_exists(&conn, "family_child"));
        let (person, family, sort): (i64, Option<i64>, i64) = conn
            .query_row(
                "SELECT person_id, family_id, date_sort FROM event WHERE id = 7",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((person, family, sort), (1, None, 2400000));
        // An event needs exactly one owner now.
        assert!(
            conn.execute("INSERT INTO event (kind) VALUES ('birth')", [])
                .is_err()
        );
    }

    #[test]
    fn a_version_4_file_gets_notes_and_sources() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..4]).unwrap();
        conn.execute_batch("INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0);")
            .unwrap();

        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 4);
        for table in ["repository", "source", "citation"] {
            assert!(table_exists(&conn, table), "{table}");
        }
        let note: String = conn
            .query_row("SELECT note FROM person WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(note, "");
        // A citation belongs to exactly one record.
        conn.execute_batch("INSERT INTO source (id, title) VALUES (1, 'S');")
            .unwrap();
        assert!(
            conn.execute("INSERT INTO citation (source_id) VALUES (1)", [])
                .is_err()
        );
        conn.execute(
            "INSERT INTO citation (source_id, person_id) VALUES (1, 1)",
            [],
        )
        .unwrap();
    }

    #[test]
    fn a_version_5_file_gets_media() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..5]).unwrap();
        conn.execute_batch("INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0);")
            .unwrap();

        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 5);
        for table in [
            "media_file",
            "media_chunk",
            "media_avatar",
            "media",
            "media_link",
        ] {
            assert!(table_exists(&conn, table), "{table}");
        }
        let photo: Option<i64> = conn
            .query_row("SELECT photo_id FROM person WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(photo, None);
        // A link belongs to exactly one record.
        conn.execute_batch(
            "INSERT INTO media_file (id, sha256, size, mime) VALUES (1, x'00', 0, 'text/plain');
             INSERT INTO media (id, file_id, kind, file_name, added_at)
             VALUES (1, 1, 'other', 'a.txt', 0);",
        )
        .unwrap();
        assert!(
            conn.execute("INSERT INTO media_link (media_id) VALUES (1)", [])
                .is_err()
        );
        conn.execute(
            "INSERT INTO media_link (media_id, person_id) VALUES (1, 1)",
            [],
        )
        .unwrap();
    }

    #[test]
    fn a_version_6_file_gets_tree_settings() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..6]).unwrap();
        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 6);
        let main: Option<i64> = conn
            .query_row(
                "SELECT main_person_id FROM tree_setting WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(main, None);
        // There is only ever one row.
        assert!(
            conn.execute("INSERT INTO tree_setting (id) VALUES (2)", [])
                .is_err()
        );
    }

    #[test]
    fn a_version_8_file_gets_photo_tags_on_person_links_only() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..8]).unwrap();
        conn.execute_batch(
            "INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0);
             INSERT INTO source (id, title) VALUES (1, 'S');
             INSERT INTO media_file (id, sha256, size, mime) VALUES (1, x'00', 0, 'image/png');
             INSERT INTO media (id, file_id, kind, file_name, added_at)
             VALUES (1, 1, 'photo', 'a.png', 0);
             INSERT INTO media_link (id, media_id, person_id) VALUES (1, 1, 1);
             INSERT INTO media_link (id, media_id, source_id) VALUES (2, 1, 1);",
        )
        .unwrap();
        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 8);
        let tag: Option<String> = conn
            .query_row("SELECT tag FROM media_link WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tag, None);
        conn.execute("UPDATE media_link SET tag = '0,0,10,10' WHERE id = 1", [])
            .unwrap();
        assert!(
            conn.execute("UPDATE media_link SET tag = '0,0,10,10' WHERE id = 2", [])
                .is_err()
        );
    }

    #[test]
    fn a_version_9_file_gets_associations_and_labels() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &MIGRATIONS[..9]).unwrap();
        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 9);
        for table in ["association", "label", "person_label"] {
            assert!(table_exists(&conn, table), "{table}");
        }
        conn.execute_batch(
            "INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0);
             INSERT INTO label (id, name, color) VALUES (1, 'А', 'red');
             INSERT INTO person_label (person_id, label_id) VALUES (1, 1);",
        )
        .unwrap();
        // Nobody is their own godparent, and a label is given once.
        assert!(
            conn.execute(
                "INSERT INTO association (person_id, associate_id, role) VALUES (1, 1, 'friend')",
                [],
            )
            .is_err()
        );
        assert!(
            conn.execute(
                "INSERT INTO person_label (person_id, label_id) VALUES (1, 1)",
                []
            )
            .is_err()
        );
    }

    /// Every row of a table, column by column, for the given columns.
    fn rows(conn: &Connection, table: &str, columns: &str) -> Vec<Vec<rusqlite::types::Value>> {
        let mut stmt = conn
            .prepare(&format!("SELECT {columns} FROM {table} ORDER BY id"))
            .unwrap();
        let count = stmt.column_count();
        stmt.query_map([], |row| (0..count).map(|index| row.get(index)).collect())
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn a_version_13_file_keeps_everything_and_gets_event_details_and_clans() {
        // v0.3.0 writes schema 13.
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        migrate(&mut conn, &MIGRATIONS[..13]).unwrap();
        conn.execute_batch(
            r#"INSERT INTO person (id, created_at, updated_at) VALUES (1, 0, 0), (2, 0, 0);
             INSERT INTO family (id, kind, partner1_id, partner2_id) VALUES (1, 'marriage', 1, 2);
             INSERT INTO person (id, created_at, updated_at) VALUES (3, 0, 0);
             INSERT INTO family_child (id, family_id, person_id, relation1, relation2)
             VALUES (1, 1, 3, 'biological', 'adopted');
             INSERT INTO event (id, person_id, kind, date, date_sort, description, note)
             VALUES (1, 1, 'birth',
                     '{"kind":"plain","start":{"year":1890,"month":3,"day":5}}', 2411432,
                     'близнак', '<p>б</p>');
             INSERT INTO event (id, family_id, kind) VALUES (2, 1, 'church_marriage');
             INSERT INTO source (id, title) VALUES (1, 'S');
             INSERT INTO citation (id, source_id, event_id) VALUES (1, 1, 1), (2, 1, 2);
             INSERT INTO media_file (id, sha256, size, mime) VALUES (1, x'00', 0, 'image/png');
             INSERT INTO media (id, file_id, kind, file_name, added_at)
             VALUES (1, 1, 'photo', 'a.png', 0);
             INSERT INTO media_link (id, media_id, event_id) VALUES (1, 1, 1), (2, 1, 2);
             INSERT INTO association (id, person_id, associate_id, role, event_id)
             VALUES (1, 1, 2, 'friend', 1), (2, 2, 1, 'friend', 2);"#,
        )
        .unwrap();
        let event_columns = "id, person_id, family_id, kind, custom_kind, date, date_sort,
             place_id, description, note";
        let read = |conn: &Connection| {
            let mut all = vec![
                rows(conn, "event", event_columns),
                rows(
                    conn,
                    "family_child",
                    "id, family_id, person_id, relation1, relation2",
                ),
            ];
            for table in [
                "person",
                "family",
                "citation",
                "media",
                "media_link",
                "association",
            ] {
                all.push(rows(conn, table, "*"));
            }
            all
        };
        let before = read(&conn);

        assert_eq!(migrate(&mut conn, MIGRATIONS).unwrap(), 13);
        assert_eq!(read(&conn), before);
        use rusqlite::types::Value::{Integer, Null, Text};
        assert_eq!(
            rows(&conn, "family_child", "inherit1, inherit2"),
            vec![vec![Text("auto".into()), Text("auto".into())]]
        );
        assert_eq!(
            rows(&conn, "event", "time, registered, both_rites"),
            vec![vec![Null, Null, Integer(0)]; 2]
        );
        let broken: i64 = conn
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(broken, 0);
        assert!(
            conn.execute("UPDATE event SET both_rites = 2 WHERE id = 2", [])
                .is_err()
        );
        assert!(
            conn.execute("UPDATE family_child SET inherit1 = 'x'", [])
                .is_err()
        );
        // A clan is given or taken off once for a person.
        conn.execute_batch(
            "INSERT INTO clan (id, name, color) VALUES (1, 'Желеви', 'red');
             INSERT INTO person_clan (person_id, clan_id, granted) VALUES (1, 1, 1);",
        )
        .unwrap();
        assert!(
            conn.execute(
                "INSERT INTO person_clan (person_id, clan_id, granted) VALUES (1, 1, 0)",
                [],
            )
            .is_err()
        );
    }

    #[test]
    fn applies_all_migrations_to_a_new_database() {
        let mut conn = Connection::open_in_memory().unwrap();
        assert_eq!(migrate(&mut conn, TWO).unwrap(), 0);
        assert_eq!(schema_version(&conn).unwrap(), 2);
        assert!(table_exists(&conn, "a"));
        assert!(table_exists(&conn, "b"));
    }

    #[test]
    fn applies_only_the_missing_migrations() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn, &TWO[..1]).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), 1);

        assert_eq!(migrate(&mut conn, TWO).unwrap(), 1);
        assert_eq!(schema_version(&conn).unwrap(), 2);
        assert!(table_exists(&conn, "b"));

        // Nothing left to do: running again is a no-op.
        assert_eq!(migrate(&mut conn, TWO).unwrap(), 2);
    }

    #[test]
    fn a_failed_migration_is_rolled_back_completely() {
        let broken: &[Migration] = &[
            TWO[0],
            Migration {
                version: 2,
                // The first statement succeeds, the second fails (table `a` exists).
                sql: "CREATE TABLE c (z INTEGER); CREATE TABLE a (x INTEGER);",
            },
        ];
        let mut conn = Connection::open_in_memory().unwrap();
        let error = migrate(&mut conn, broken).unwrap_err();
        assert_eq!(error.code, ErrorCode::Database);
        assert!(error.message.contains("migration 2"));
        assert_eq!(schema_version(&conn).unwrap(), 1);
        assert!(!table_exists(&conn, "c"));
    }

    #[test]
    fn refuses_a_newer_schema() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", 3).unwrap();
        let error = migrate(&mut conn, TWO).unwrap_err();
        assert_eq!(error.code, ErrorCode::TooNew);
        assert_eq!(schema_version(&conn).unwrap(), 3);
    }
}
