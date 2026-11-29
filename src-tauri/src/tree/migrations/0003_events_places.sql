-- Places, events and dated names (step 1.3, spec 5.2–5.5).
--
-- Dates are stored as JSON (see src/tree/dates.rs) next to a sort day: a Julian day
-- number, one scale for old-style and new-style dates. Free-text dates have no sort day.
-- As in 0002, there is no ON DELETE CASCADE (see src/tree/history.rs).

CREATE TABLE place (
    id INTEGER PRIMARY KEY,
    -- The place this one lies in (village → municipality → province → country).
    parent_id INTEGER REFERENCES place (id),
    kind TEXT NOT NULL DEFAULT 'other'
        CHECK (kind IN ('hamlet', 'village', 'town', 'municipality', 'district', 'province', 'country', 'other')),
    name TEXT NOT NULL,
    -- Decimal degrees, entered by hand for now (for the map later).
    latitude REAL CHECK (latitude BETWEEN -90 AND 90),
    longitude REAL CHECK (longitude BETWEEN -180 AND 180)
) STRICT;

CREATE INDEX place_by_parent ON place (parent_id);

-- Old and other names of a place, e.g. the name a village had until 1934.
CREATE TABLE place_name (
    id INTEGER PRIMARY KEY,
    place_id INTEGER NOT NULL REFERENCES place (id),
    name TEXT NOT NULL,
    date TEXT,
    date_sort INTEGER,
    note TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX place_name_by_place ON place_name (place_id);

-- Events of a person. Couple events (step 1.4) will get their own owner column, so
-- person_id may be NULL.
CREATE TABLE event (
    id INTEGER PRIMARY KEY,
    person_id INTEGER REFERENCES person (id),
    kind TEXT NOT NULL
        CHECK (kind IN ('birth', 'baptism', 'death', 'burial', 'education', 'occupation',
                        'residence', 'migration', 'military', 'religion', 'award', 'other')),
    -- The user's own type for kind 'other' (e.g. "Кумство"); '' otherwise.
    custom_kind TEXT NOT NULL DEFAULT '',
    date TEXT,
    date_sort INTEGER,
    place_id INTEGER REFERENCES place (id),
    description TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX event_by_person ON event (person_id);
CREATE INDEX event_by_place ON event (place_id);

-- The period of an additional name (e.g. a married name "from 1912").
ALTER TABLE person_name ADD COLUMN date TEXT;
ALTER TABLE person_name ADD COLUMN date_sort INTEGER;
