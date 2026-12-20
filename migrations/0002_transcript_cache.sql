-- Cache of YouTube caption-track lookups (backend/transcript.mjs). YouTube's
-- InnerTube player endpoint is intermittently blocked from some Cloudflare
-- data centres; a warmed row makes every later call for that video answer from
-- D1 instead of YouTube. Rows expire after TRANSCRIPT_CACHE_TTL_MS (5h) since
-- the cached caption URLs carry signed params that expire with them.
CREATE TABLE IF NOT EXISTS transcript_cache (
  video_id TEXT PRIMARY KEY,
  meta TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
