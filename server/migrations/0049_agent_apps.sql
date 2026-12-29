-- Pages keep their immutable MF build. Only the installable Skill and native
-- runtime bytes are stored here. Source directories and local state stay local.
CREATE TABLE agent_app_releases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL REFERENCES auth_users(id),
    name text NOT NULL,
    version text NOT NULL,
    page_build_id uuid REFERENCES user_page_builds(id),
    manifest jsonb NOT NULL,
    digest text NOT NULL,
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(owner_id, name, version)
);
CREATE INDEX agent_app_release_owner ON agent_app_releases(owner_id,name,published_at DESC);
CREATE TABLE agent_app_chunks (
    release_id uuid NOT NULL REFERENCES agent_app_releases(id) ON DELETE CASCADE,
    component text NOT NULL CHECK (component IN ('skill','daemon')),
    part integer NOT NULL CHECK (part >= 0),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 196608),
    PRIMARY KEY(release_id,component,part)
);
-- Revocation stops new downloads. Existing installations do not depend on the invitation.
CREATE TABLE agent_app_invites (
    digest text PRIMARY KEY,
    release_id uuid NOT NULL REFERENCES agent_app_releases(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_app_invites_release ON agent_app_invites(release_id);
CREATE TABLE agent_app_installs (
    user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    release_id uuid NOT NULL REFERENCES agent_app_releases(id),
    local_page_id uuid REFERENCES user_page_builds(id),
    installed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,release_id)
);
CREATE INDEX agent_app_installs_release ON agent_app_installs(release_id);
