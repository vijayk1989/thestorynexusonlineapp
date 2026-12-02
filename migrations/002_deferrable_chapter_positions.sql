ALTER TABLE chapters
    DROP CONSTRAINT chapters_story_id_position_key,
    ADD CONSTRAINT chapters_story_id_position_key UNIQUE (story_id, position) DEFERRABLE INITIALLY IMMEDIATE;
