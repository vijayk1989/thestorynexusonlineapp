ALTER TABLE stories ADD COLUMN import_key uuid;

CREATE UNIQUE INDEX stories_owner_import_key ON stories (owner_id, import_key) WHERE import_key IS NOT NULL;
