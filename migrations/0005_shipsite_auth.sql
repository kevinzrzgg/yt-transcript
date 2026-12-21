-- Google sign-in (the owner's own client): accounts keyed by Google's sub,
-- sessions that hold only the cookie token's SHA-256, and the short-lived
-- state rows the start route hands the authorize endpoint (owner-accounts.md,
-- "Sign-in": shipsite_sessions (id, token_hash, user_sub, user_email,
-- expires_at as an ISO time) and the shipsite_session cookie).
CREATE TABLE IF NOT EXISTS shipsite_accounts (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL,
  user_email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_sub ON shipsite_sessions (user_sub);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON shipsite_sessions (expires_at);
CREATE TABLE IF NOT EXISTS shipsite_oauth_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  return_to TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON shipsite_oauth_states (expires_at);
