-- Couples (families) and their children (step 1.4, spec 5.6), and couple events.
-- As before, there is no ON DELETE CASCADE (see src/tree/history.rs).

-- Up to two partners of any sex. Both may be missing only for siblings whose parents
-- are unknown (the app then requires at least two children).
CREATE TABLE family (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'unknown'
        CHECK (kind IN ('marriage', 'civil_union', 'cohabitation', 'unknown')),
    partner1_id INTEGER REFERENCES person (id),
    partner2_id INTEGER REFERENCES person (id),
    CHECK (partner1_id IS NULL OR partner2_id IS NULL OR partner1_id <> partner2_id)
) STRICT;

CREATE INDEX family_by_partner1 ON family (partner1_id);
CREATE INDEX family_by_partner2 ON family (partner2_id);

-- A child of a family, with how it is related to each partner (relation1 to partner1,
-- relation2 to partner2). The order of the children comes from their births.
CREATE TABLE family_child (
    id INTEGER PRIMARY KEY,
    family_id INTEGER NOT NULL REFERENCES family (id),
    person_id INTEGER NOT NULL REFERENCES person (id),
    relation1 TEXT NOT NULL DEFAULT 'biological'
        CHECK (relation1 IN ('biological', 'adopted', 'step', 'foster', 'unknown')),
    relation2 TEXT NOT NULL DEFAULT 'biological'
        CHECK (relation2 IN ('biological', 'adopted', 'step', 'foster', 'unknown')),
    UNIQUE (family_id, person_id)
) STRICT;

CREATE INDEX family_child_by_person ON family_child (person_id);

-- Events now belong to a person or to a couple, and couples have their own kinds.
-- SQLite cannot change a CHECK constraint, so the table is rebuilt. Nothing refers to
-- the event table, so it can be dropped and renamed inside the migration.
CREATE TABLE event_new (
    id INTEGER PRIMARY KEY,
    person_id INTEGER REFERENCES person (id),
    family_id INTEGER REFERENCES family (id),
    kind TEXT NOT NULL
        CHECK (kind IN ('birth', 'baptism', 'death', 'burial', 'education', 'occupation',
                        'residence', 'migration', 'military', 'religion', 'award',
                        'engagement', 'civil_marriage', 'church_marriage', 'separation',
                        'divorce', 'other')),
    custom_kind TEXT NOT NULL DEFAULT '',
    date TEXT,
    date_sort INTEGER,
    place_id INTEGER REFERENCES place (id),
    description TEXT NOT NULL DEFAULT '',
    -- Exactly one owner.
    CHECK ((person_id IS NULL) <> (family_id IS NULL))
) STRICT;

INSERT INTO event_new (id, person_id, kind, custom_kind, date, date_sort, place_id, description)
    SELECT id, person_id, kind, custom_kind, date, date_sort, place_id, description FROM event;
DROP TABLE event;
ALTER TABLE event_new RENAME TO event;

CREATE INDEX event_by_person ON event (person_id);
CREATE INDEX event_by_family ON event (family_id);
CREATE INDEX event_by_place ON event (place_id);
