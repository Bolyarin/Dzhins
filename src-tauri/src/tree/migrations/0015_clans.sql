-- Clans ("джинс", spec 5.13). A clan passes from a father to his children, so who has
-- one is computed on every read (src/tree/clans.rs). Only what the user chose is kept.
CREATE TABLE clan (
    id INTEGER PRIMARY KEY,
    -- Names differ also ignoring case, which the app checks, as for labels.
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE person_clan (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES person (id),
    clan_id INTEGER NOT NULL REFERENCES clan (id),
    -- 1: given by hand; 0: taken off by hand although the father has it.
    granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
    UNIQUE (person_id, clan_id)
) STRICT;

CREATE INDEX person_clan_by_clan ON person_clan (clan_id);

-- Whether the child inherits the clans of partner 1 and of partner 2. 'auto' follows
-- the relation: yes for a biological or unknown one, no for the others.
ALTER TABLE family_child ADD COLUMN inherit1 TEXT NOT NULL DEFAULT 'auto'
    CHECK (inherit1 IN ('auto', 'on', 'off'));
ALTER TABLE family_child ADD COLUMN inherit2 TEXT NOT NULL DEFAULT 'auto'
    CHECK (inherit2 IN ('auto', 'on', 'off'));
