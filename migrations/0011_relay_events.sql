-- Shared event-id ledger for payment fulfillment. Both delivery paths — the
-- signed webhook (/api/pay/webhook) and the platform relay (/api/pay/relay,
-- verified by handleShipsiteRelay) — land in one fulfillStripeEvent(event,
-- env). A processed event id is claimed once, so a provider retry on either
-- path is a no-op and a settled order is never granted twice.
CREATE TABLE IF NOT EXISTS shipsite_relay_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at_ms INTEGER NOT NULL
);
