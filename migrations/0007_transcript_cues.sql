-- Global cache of fetched caption cues (backend/transcript.mjs handleTranscript).
-- caches.default only caches per colo, and some Cloudflare colos are blocked by
-- YouTube outright for a while: a colo that cannot fetch the cues would keep
-- missing forever. A row here is global, so every colo answers a warmed video
-- from D1. Rows expire after CUES_CACHE_TTL_MS (7 days).
CREATE TABLE IF NOT EXISTS transcript_cues (
  video_id TEXT NOT NULL,
  language TEXT NOT NULL,
  kind TEXT NOT NULL,
  cues TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (video_id, language, kind)
);
