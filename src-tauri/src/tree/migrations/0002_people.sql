-- People and their names (step 1.2, spec 5.1 and 5.2).
--
-- There is no ON DELETE CASCADE: every change goes through the undo history row by row
-- (src/tree/history.rs), so a delete that forgets a dependent row must fail loudly.

CREATE TABLE person (
    id INTEGER PRIMARY KEY,
    sex TEXT NOT NULL DEFAULT 'unknown'
        CHECK (sex IN ('male', 'female', 'other', 'unknown')),
    -- 'auto' works it out from the events (step 1.3); the others are set by hand.
    living TEXT NOT NULL DEFAULT 'auto'
        CHECK (living IN ('auto', 'living', 'deceased')),
    -- Milliseconds since the Unix epoch.
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

-- Every person has exactly one 'main' name and any number of other names.
CREATE TABLE person_name (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES person (id),
    kind TEXT NOT NULL
        CHECK (kind IN ('main', 'birth', 'married', 'adopted', 'latin', 'alias', 'religious', 'other')),
    prefix TEXT NOT NULL DEFAULT '',
    given TEXT NOT NULL DEFAULT '',
    patronymic TEXT NOT NULL DEFAULT '',
    surname TEXT NOT NULL DEFAULT '',
    birth_surname TEXT NOT NULL DEFAULT '',
    nickname TEXT NOT NULL DEFAULT '',
    suffix TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX person_name_by_person ON person_name (person_id);
CREATE UNIQUE INDEX person_main_name ON person_name (person_id) WHERE kind = 'main';
