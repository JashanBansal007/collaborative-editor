-- Bumped whenever a document is replaced wholesale (version restore). Clients
-- must present the current generation when they open a socket; a client holding
-- a pre-restore copy is refused and rebuilds from scratch instead of pushing its
-- stale content back into the document.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;
