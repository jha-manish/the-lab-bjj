-- Migration number: 0003 	 Member photos (taken at membership sign-up) so staff can recognise people at check-in
--
-- One current photo per person; a new one replaces the old. Photos are resized
-- in the browser before upload (JPEG, longest side 640px, typically 30–80 KB).
CREATE TABLE member_photos (
  person_id    TEXT PRIMARY KEY REFERENCES people(id),
  content_type TEXT NOT NULL CHECK (content_type = 'image/jpeg'),
  bytes        BLOB NOT NULL,
  byte_size    INTEGER NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('web', 'front_desk')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
