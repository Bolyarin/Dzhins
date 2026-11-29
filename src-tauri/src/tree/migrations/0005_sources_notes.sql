-- Notes, repositories, sources and citations (step 1.5, spec 5.9 and 5.10).
-- As before, there is no ON DELETE CASCADE (see src/tree/history.rs).

-- One formatted note per record (HTML written by the editor; '' for none).
ALTER TABLE person ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE family ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE event ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE place ADD COLUMN note TEXT NOT NULL DEFAULT '';

-- An archive or library.
CREATE TABLE repository (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE source (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    -- Description or edition.
    publication TEXT NOT NULL DEFAULT '',
    repository_id INTEGER REFERENCES repository (id),
    note TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX source_by_repository ON source (repository_id);

-- A reference to a source from exactly one record: a person, one of their names, an
-- event or a couple.
CREATE TABLE citation (
    id INTEGER PRIMARY KEY,
    source_id INTEGER NOT NULL REFERENCES source (id),
    person_id INTEGER REFERENCES person (id),
    name_id INTEGER REFERENCES person_name (id),
    event_id INTEGER REFERENCES event (id),
    family_id INTEGER REFERENCES family (id),
    -- Page or other details.
    page TEXT NOT NULL DEFAULT '',
    date TEXT,
    date_sort INTEGER,
    -- GEDCOM QUAY: 0 unreliable, 1 questionable, 2 secondary, 3 primary; NULL not given.
    reliability INTEGER CHECK (reliability BETWEEN 0 AND 3),
    note TEXT NOT NULL DEFAULT '',
    CHECK ((person_id IS NOT NULL) + (name_id IS NOT NULL) + (event_id IS NOT NULL)
           + (family_id IS NOT NULL) = 1)
) STRICT;

CREATE INDEX citation_by_source ON citation (source_id);
CREATE INDEX citation_by_person ON citation (person_id);
CREATE INDEX citation_by_name ON citation (name_id);
CREATE INDEX citation_by_event ON citation (event_id);
CREATE INDEX citation_by_family ON citation (family_id);
