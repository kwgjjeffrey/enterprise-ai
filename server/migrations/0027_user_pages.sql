CREATE TABLE user_page_builds (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth_users(id),
    name text NOT NULL,
    version text NOT NULL,
    page_schema jsonb NOT NULL,
    files jsonb NOT NULL,
    ready boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(owner_id,name,version)
);
CREATE TABLE user_pages (
    asset_path text PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES auth_users(id),
    build_id uuid NOT NULL REFERENCES user_page_builds(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);
