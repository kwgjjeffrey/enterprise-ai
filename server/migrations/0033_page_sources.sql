CREATE TABLE user_page_sources (
    build_id uuid PRIMARY KEY REFERENCES user_page_builds(id) ON DELETE CASCADE,
    source_sha256 text NOT NULL,
    files jsonb NOT NULL,
    ready boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
