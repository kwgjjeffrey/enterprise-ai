CREATE TABLE interview_rooms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    activity_id uuid NOT NULL UNIQUE REFERENCES activities(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);
