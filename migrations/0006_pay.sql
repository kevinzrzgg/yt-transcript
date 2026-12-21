-- Paid plans: pending checkout orders and granted entitlements (Waffo).
-- An order is written before the visitor leaves for the cashier; the
-- entitlement is granted once, atomically, per (store, mode, order).
CREATE TABLE IF NOT EXISTS shipsite_orders (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  provider_order_id TEXT,
  store TEXT,
  mode TEXT NOT NULL,
  tier TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount_usd TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  user_sub TEXT,
  buyer_email TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_session ON shipsite_orders (session_id);

CREATE TABLE IF NOT EXISTS shipsite_entitlements (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  store TEXT NOT NULL,
  mode TEXT NOT NULL,
  tier TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_sub TEXT,
  buyer_email TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  provider_order_id TEXT,
  period_start INTEGER NOT NULL,
  period_end INTEGER,
  granted_at INTEGER NOT NULL,
  updated_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entitlement_grant ON shipsite_entitlements (store, mode, order_id);
