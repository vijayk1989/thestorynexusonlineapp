CREATE TABLE workspace_story_context (
    story_id uuid PRIMARY KEY REFERENCES stories(id) ON DELETE CASCADE,
    details jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);
