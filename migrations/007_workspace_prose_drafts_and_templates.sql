CREATE TABLE workspace_prose_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id uuid NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    chapter_id uuid REFERENCES chapters(id) ON DELETE SET NULL,
    chapter_title text,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
    content text NOT NULL,
    word_count integer NOT NULL CHECK (word_count >= 0),
    details jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_prose_drafts_story_created ON workspace_prose_drafts (story_id, created_at DESC, id);
CREATE INDEX workspace_prose_drafts_chapter ON workspace_prose_drafts (chapter_id);

CREATE TABLE workspace_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
    content text NOT NULL,
    template_type text NOT NULL CHECK (template_type IN ('chat', 'other')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX workspace_templates_owner_name ON workspace_templates (owner_id, lower(name));
