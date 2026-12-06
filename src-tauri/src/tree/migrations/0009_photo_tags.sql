-- People marked on a photo (spec 5.8): the rectangle on the person's link with the
-- photo, as "x,y,width,height" in ten-thousandths of the picture (like a crop).
ALTER TABLE media_link ADD COLUMN tag TEXT CHECK (tag IS NULL OR person_id IS NOT NULL);
