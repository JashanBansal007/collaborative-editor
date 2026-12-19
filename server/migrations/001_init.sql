-- Documents, their append-only update log, and compacted snapshots.
-- A document's state = latest snapshot + every update with seq > snapshot.seq.

CREATE TABLE IF NOT EXISTS documents (
  id          uuid PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  last_seq    bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS document_updates (
  id          bigserial PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq         bigint NOT NULL,
  payload     bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, seq)
);

CREATE TABLE IF NOT EXISTS document_snapshots (
  id          bigserial PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq         bigint NOT NULL,
  state       bytea NOT NULL,
  byte_size   integer NOT NULL,
  label       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_updates_doc_seq_idx ON document_updates (document_id, seq);
CREATE INDEX IF NOT EXISTS document_snapshots_doc_id_idx ON document_snapshots (document_id, id DESC);
