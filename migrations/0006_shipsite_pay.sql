-- Shipsite selling: checkout orders and the entitlements they grant.
-- orders: one row per checkout started (opaque ref = Waffo orderMerchantExternalId),
-- bound to the buyer (Google sub) or the guest cookie that started it.
CREATE TABLE IF NOT EXISTS shipsite_pay_orders (
  ref TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  product_id TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  amount TEXT NOT NULL,
  regular_amount TEXT,
  intro INTEGER NOT NULL DEFAULT 0,
  user_sub TEXT,
  user_email TEXT,
  guest_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  waffo_order_id TEXT,
  waffo_session_id TEXT,
  paid_at INTEGER,
  granted_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pay_orders_buyer ON shipsite_pay_orders (user_sub);
CREATE INDEX IF NOT EXISTS idx_pay_orders_email ON shipsite_pay_orders (user_email);
CREATE INDEX IF NOT EXISTS idx_pay_orders_waffo ON shipsite_pay_orders (waffo_order_id);

-- entitlements: one row per settled payment (subscription or one-time pass),
-- idempotent on the provider order id, readable by Google sub or buyer email.
CREATE TABLE IF NOT EXISTS shipsite_entitlements (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  buyer_email TEXT,
  tier_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  waffo_order_id TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entitlements_sub ON shipsite_entitlements (user_sub);
