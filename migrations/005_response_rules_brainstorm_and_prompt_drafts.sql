CREATE TABLE workspace_response_rules (
    owner_id text PRIMARY KEY,
    rules jsonb NOT NULL
);

CREATE TABLE workspace_brainstorm_chats (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id uuid NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    chapter_id uuid REFERENCES chapters(id) ON DELETE SET NULL,
    title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
    messages jsonb NOT NULL DEFAULT '[]',
    draft_input text NOT NULL DEFAULT '',
    prompt_id text,
    universal_system_prompt_id text,
    revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_brainstorm_chats_story_updated ON workspace_brainstorm_chats (story_id, updated_at DESC, id);

CREATE TABLE workspace_prompt_drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    story_id uuid NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    chapter_id uuid REFERENCES chapters(id) ON DELETE SET NULL,
    chapter_title text,
    source text NOT NULL CHECK (source IN ('scene_beat', 'brainstorm')),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
    content text NOT NULL,
    prompt_id text,
    model jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_prompt_drafts_story_updated ON workspace_prompt_drafts (story_id, updated_at DESC, id);
