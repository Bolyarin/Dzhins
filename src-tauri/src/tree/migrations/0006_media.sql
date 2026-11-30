-- Media: photos, documents, audio and video (step 1.6, spec 5.8).
--
-- media_file, media_chunk and media_avatar hold file contents. They are outside the
-- undo history (see src/tree/media.rs): their rows never change, and the ones that no
-- media item uses any more are deleted when the tree is opened or closed. The other
-- tables follow the usual rules (no ON DELETE CASCADE, see src/tree/history.rs).

-- The contents of one file, stored once however many media items use it.
CREATE TABLE media_file (
    id INTEGER PRIMARY KEY,
    sha256 BLOB NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    -- From the contents for pictures, from the file name otherwise.
    mime TEXT NOT NULL,
    -- A small JPEG, for the pictures the app can read; NULL for other files.
    thumbnail BLOB,
    width INTEGER,
    height INTEGER
) STRICT;

-- The bytes of a file in parts of 1 MiB, so that a file can be of any size.
CREATE TABLE media_chunk (
    id INTEGER PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES media_file (id),
    seq INTEGER NOT NULL,
    data BLOB NOT NULL,
    UNIQUE (file_id, seq)
) STRICT;

-- Profile photos cut out of a picture (`crop` is "x,y,width,height" as fractions).
CREATE TABLE media_avatar (
    file_id INTEGER NOT NULL REFERENCES media_file (id),
    crop TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (file_id, crop)
) STRICT;

-- A media item: a file with its title, date, place and the rest.
CREATE TABLE media (
    id INTEGER PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES media_file (id),
    -- photo, document, audio, video or other.
    kind TEXT NOT NULL,
    -- The name the file had when it was added, e.g. 'IMG_0012.jpg'.
    file_name TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    date TEXT,
    date_sort INTEGER,
    place_id INTEGER REFERENCES place (id),
    description TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    added_at INTEGER NOT NULL
) STRICT;

CREATE INDEX media_by_file ON media (file_id);
CREATE INDEX media_by_place ON media (place_id);

-- Connects a media item with exactly one record: a person, a couple, an event, a
-- source or a place.
CREATE TABLE media_link (
    id INTEGER PRIMARY KEY,
    media_id INTEGER NOT NULL REFERENCES media (id),
    person_id INTEGER REFERENCES person (id),
    family_id INTEGER REFERENCES family (id),
    event_id INTEGER REFERENCES event (id),
    source_id INTEGER REFERENCES source (id),
    place_id INTEGER REFERENCES place (id),
    CHECK ((person_id IS NOT NULL) + (family_id IS NOT NULL) + (event_id IS NOT NULL)
           + (source_id IS NOT NULL) + (place_id IS NOT NULL) = 1)
) STRICT;

CREATE INDEX media_link_by_media ON media_link (media_id);
CREATE INDEX media_link_by_person ON media_link (person_id);
CREATE INDEX media_link_by_family ON media_link (family_id);
CREATE INDEX media_link_by_event ON media_link (event_id);
CREATE INDEX media_link_by_source ON media_link (source_id);
CREATE INDEX media_link_by_place ON media_link (place_id);

-- The profile photo: a picture of the person and the square cut out of it.
ALTER TABLE person ADD COLUMN photo_id INTEGER REFERENCES media (id);
ALTER TABLE person ADD COLUMN photo_crop TEXT;
