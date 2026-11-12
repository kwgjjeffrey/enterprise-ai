CREATE TABLE auth_agent_codes (
    code_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth_users(id),
    provider_id TEXT NOT NULL,
    challenge TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE TABLE auth_agent_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth_users(id),
    provider_id TEXT NOT NULL,
    refresh_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 days',
    revoked BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX auth_agent_grants_user_idx ON auth_agent_grants(user_id);
