-- Contact messages land in shipsite_contact_messages: one row per message with
-- the path it was sent from and the payload (name, email, message) as JSON, so
-- the owner's inbox and the QA probe read the same table.
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_created ON shipsite_contact_messages (created_at);

-- Carry over anything the earlier contact_messages table already held, then retire it.
INSERT INTO shipsite_contact_messages (id, path, payload, created_at)
  SELECT id, page, json_object('name', name, 'email', email, 'message', message), created_at
  FROM contact_messages
  WHERE id NOT IN (SELECT id FROM shipsite_contact_messages);
DROP TABLE contact_messages;
