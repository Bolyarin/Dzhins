-- Settings of the tree (step 1.7, spec 5.11). One row with id 1, so that changing a
-- setting goes through the undo history like any other row.
CREATE TABLE tree_setting (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    -- The family view starts from this person.
    main_person_id INTEGER REFERENCES person (id)
) STRICT;

INSERT INTO tree_setting (id) VALUES (1);
