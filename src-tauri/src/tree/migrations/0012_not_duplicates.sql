-- Pairs the user marked "not duplicates" (spec 7.2): kind is person, place or source,
-- first_id < second_id.
CREATE TABLE not_duplicate (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('person', 'place', 'source')),
    first_id INTEGER NOT NULL,
    second_id INTEGER NOT NULL,
    CHECK (first_id < second_id),
    UNIQUE (kind, first_id, second_id)
) STRICT;
