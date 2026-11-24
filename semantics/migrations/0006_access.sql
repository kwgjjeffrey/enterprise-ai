CREATE TABLE access_roles (
    id text PRIMARY KEY,
    rules text NOT NULL,
    users text[] NOT NULL
);

CREATE TABLE access_grants (
    resource text PRIMARY KEY,
    users text[] NOT NULL,
    roles text[] NOT NULL,
    row_sql text
);

CREATE TABLE access_subject_attributes (
    subject text PRIMARY KEY,
    attributes jsonb NOT NULL
);

CREATE TABLE access_user_resources (
    subject text PRIMARY KEY,
    resources jsonb NOT NULL
);
