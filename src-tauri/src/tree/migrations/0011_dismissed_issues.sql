-- Findings of the data checks the user marked "not an error" (spec 7.1), by key:
-- the kind of finding with the people and the event it is about.
CREATE TABLE dismissed_issue (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL UNIQUE
) STRICT;
