-- Access for bots and agents (shavit-bot, Claude, any other agent).
-- Each agent gets its own key. Only a fingerprint (SHA-256) of the key is kept,
-- so the key itself is shown once, when it is made, and can never be read back.
CREATE TABLE agent_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,              -- e.g. "בוט וואטסאפ"
  prefix TEXT NOT NULL,            -- first letters of the key, to recognise it in lists
  hash TEXT NOT NULL UNIQUE,       -- SHA-256 of the full key
  scopes TEXT NOT NULL,            -- JSON list: read, book, edit, cancel
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT                  -- set = the key no longer works
);

-- Every call an agent makes (read or change), newest last. Trimmed to the last 3000.
CREATE TABLE agent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  key_id TEXT,
  key_name TEXT,
  via TEXT NOT NULL,               -- api | mcp
  action TEXT NOT NULL,            -- e.g. create_booking
  target TEXT,                     -- booking number / id when there is one
  ok INTEGER NOT NULL,
  detail TEXT
);
CREATE INDEX agent_log_key ON agent_log(key_id);
