-- Schema v1: settings of the tree as key/value pairs
-- (created_at, created_with; later description, main person, ...).
CREATE TABLE tree_meta (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
) STRICT;
