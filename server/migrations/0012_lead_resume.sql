ALTER TABLE leads ADD COLUMN resume JSONB NOT NULL DEFAULT '{"summary":"","skills":[],"experience":[],"education":[]}'::jsonb CHECK (jsonb_typeof(resume) = 'object');
