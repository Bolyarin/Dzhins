-- Richer events (spec 5.3, 5.6): the time of an exact date ("HH:MM"), the date a birth
-- was registered (JSON like `date`) and a marriage that is both civil and church (its
-- kind stays the one the user chose).
ALTER TABLE event ADD COLUMN time TEXT;
ALTER TABLE event ADD COLUMN registered TEXT;
ALTER TABLE event ADD COLUMN both_rites INTEGER NOT NULL DEFAULT 0 CHECK (both_rites IN (0, 1));
