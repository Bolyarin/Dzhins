-- The note for the whole tree, which is also its description (spec 5.11).
ALTER TABLE tree_setting ADD COLUMN note TEXT NOT NULL DEFAULT '';
