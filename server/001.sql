BEGIN;
CREATE TABLE IF NOT EXISTS people(
  id text PRIMARY KEY, name text NOT NULL, reader boolean NOT NULL, password text NOT NULL
);
ALTER TABLE people ADD COLUMN IF NOT EXISTS admin boolean NOT NULL DEFAULT false;
ALTER TABLE people ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS sessions(
  token text PRIMARY KEY, person text REFERENCES people(id) ON DELETE CASCADE,
  expires timestamptz NOT NULL
);
-- A single lock on the case serializes permissions, documents, history and workflow changes.
CREATE TABLE IF NOT EXISTS matters(
  id uuid PRIMARY KEY, body jsonb NOT NULL,
  CHECK (body->>'id'=id::text AND body ? 'owner' AND body ? 'history')
);
CREATE UNIQUE INDEX IF NOT EXISTS matter_number ON matters(lower(body->>'number'));
CREATE INDEX IF NOT EXISTS matter_member ON matters USING gin((body->'members'));
COMMIT;
