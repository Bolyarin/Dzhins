-- Other relations between people (spec 5.7), as GEDCOM's ASSO: the associate is the
-- person's `role` (e.g. their godparent), maybe at an event of the person or of one
-- of their couples.
CREATE TABLE association (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES person (id),
    associate_id INTEGER NOT NULL REFERENCES person (id),
    -- godparent, kum, witness, guardian, friend or other.
    role TEXT NOT NULL,
    -- The user's own name of the role, for 'other'.
    custom_role TEXT NOT NULL DEFAULT '',
    event_id INTEGER REFERENCES event (id),
    CHECK (person_id <> associate_id)
) STRICT;

CREATE INDEX association_by_person ON association (person_id);
CREATE INDEX association_by_associate ON association (associate_id);
CREATE INDEX association_by_event ON association (event_id);

-- Coloured labels for people (spec 5.12). Names differ also ignoring case, which
-- the app checks (SQLite folds only Latin letters).
CREATE TABLE label (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL
) STRICT;

CREATE TABLE person_label (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES person (id),
    label_id INTEGER NOT NULL REFERENCES label (id),
    UNIQUE (person_id, label_id)
) STRICT;

CREATE INDEX person_label_by_label ON person_label (label_id);
