-- Cached Waffo store verification for GET /api/pay/status (backend/pay.mjs):
-- one row per mode:store, holding the last successful per-tier product check
-- so status stays cheap (re-verified after one hour; failures are not cached).
CREATE TABLE IF NOT EXISTS pay_store_verify (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  verified_at INTEGER NOT NULL
);
