-- Research tasks (spec 7.6): something to check or look for, maybe about some people
-- and sources. Times are milliseconds since the Unix epoch; done_at is NULL while the
-- task is open.
CREATE TABLE task (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    done_at INTEGER
) STRICT;

CREATE TABLE task_person (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES task (id),
    person_id INTEGER NOT NULL REFERENCES person (id),
    UNIQUE (task_id, person_id)
) STRICT;

CREATE INDEX task_person_by_person ON task_person (person_id);

CREATE TABLE task_source (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES task (id),
    source_id INTEGER NOT NULL REFERENCES source (id),
    UNIQUE (task_id, source_id)
) STRICT;

CREATE INDEX task_source_by_source ON task_source (source_id);
