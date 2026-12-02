CREATE TABLE workspace_prompts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
    prompt_type text NOT NULL CHECK (prompt_type IN (
        'scene_beat', 'brainstorm', 'universal_system', 'gen_summary', 'continue_writing', 'selection_specific', 'other'
    )),
    details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, name),
    UNIQUE (owner_id, prompt_type, id)
);

CREATE TABLE workspace_prompt_defaults (
    owner_id text NOT NULL,
    prompt_type text NOT NULL CHECK (prompt_type IN ('scene_beat', 'brainstorm', 'universal_system')),
    prompt_id uuid NOT NULL,
    PRIMARY KEY (owner_id, prompt_type),
    FOREIGN KEY (owner_id, prompt_type, prompt_id) REFERENCES workspace_prompts(owner_id, prompt_type, id)
        ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
