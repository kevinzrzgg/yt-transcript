// Paid transcription of videos without captions, on Deepgram Nova-3
// (pre-recorded), per .shipsite/plan/backend-contract.md: POST /api/transcribe
// starts a metered job for a signed-in paid visitor, GET /api/transcribe/:job_id
// returns its state. The audio stream passes through this Worker to
// api.deepgram.com and is never kept: the job row stores the video id, title,
// metered started minutes and the resulting cues, nothing else. DEEPGRAM_API_KEY
// (an owner secret on this Worker) is read at call time, so the routes answer
// 503 deepgram_not_connected until it is added.
import { readSession as sessionOf } from "./auth.mjs";
import { entitlementOf, PLAN_LIMITS } from "./pay.mjs";
import { parseVideoId, loadTracks, err, PLAYER_CLIENTS } from "./transcript.mjs";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

// 10 transcription jobs a minute per account, per the backend contract.
// Per-isolate, like the transcript route's per-IP limit.
const started = new Map();
function limited(accountId) {
  const t = Date.now();
  for (const [k, v] of started) if (t - v.start > 60000) started.delete(k);
  const b = started.get(accountId) ?? { start: t, n: 0 };
  b.n += 1;
  started.set(accountId, b);
  return b.n > 10;
}

// The tier this session is actually inside: an active entitlement whose paid
// period has not ended — the same rule GET /api/pay/plan uses.
const tierOf = (entitlement) =>
  entitlement && entitlement.status === "active" && (!entitlement.period_end || new Date(String(entitlement.period_end)).getTime() > Date.now())
    ? String(entitlement.tier_id)
    : "free";

// The window an account's transcription minutes are counted in: a 31-day pass
// counts inside its own paid window, a subscription inside the current UTC
// month. The meter is the sum of started minutes over non-failed jobs in that
// window, so polling a job never counts its minutes twice.
function windowOf(entitlement) {
  const end = entitlement?.kind === "onetime" && entitlement?.period_end ? new Date(String(entitlement.period_end)).getTime() : NaN;
  if (Number.isFinite(end) && end > Date.now()) return [end - 31 * 24 * 60 * 60 * 1000, end];
  const d = new Date();
  return [Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)];
}

async function minutesUsed(env, accountId, entitlement) {
  const [start, end] = windowOf(entitlement);
  const row = await env.DB
    .prepare("SELECT COALESCE(SUM(minutes), 0) AS m FROM transcribe_jobs WHERE account_id = ? AND status != 'failed' AND created_at >= ? AND created_at < ?")
    .bind(accountId, start, end)
    .first()
    .catch(() => null);
  return Number(row?.m ?? 0);
}

// The player answer that carries the audio formats. A data-centre answer is
// intermittent, so the app clients are tried in the caption relay's order,
// twice, with the same pause between rounds.
async function playerFor(videoId) {
  for (let round = 0; round < 2; round++) {
    if (round) await new Promise((r) => setTimeout(r, 400));
    for (const c of PLAYER_CLIENTS) {
      try {
        const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": c.ua,
            ...(c.nameHeader ? { "x-youtube-client-name": c.nameHeader, "x-youtube-client-version": c.client.clientVersion } : {}),
          },
          body: JSON.stringify({ videoId, context: { client: c.client }, contentCheckOk: true, racyCheckOk: true }),
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) continue;
        const player = await res.json().catch(() => null);
        if (player?.playabilityStatus?.status === "OK" && Array.isArray(player?.streamingData?.adaptiveFormats)) return player;
      } catch {}
    }
  }
  return null;
}

// The smallest audio-only stream with a direct URL: the audio only passes
// through to Deepgram, so the thin one is the one to move.
function audioOf(player) {
  const formats = (player?.streamingData?.adaptiveFormats ?? []).filter(
    (f) => typeof f?.mimeType === "string" && f.mimeType.startsWith("audio/") && typeof f?.url === "string",
  );
  formats.sort((a, b) => (a.averageBitrate ?? a.bitrate ?? 9e9) - (b.averageBitrate ?? b.bitrate ?? 9e9));
  return formats[0] ?? null;
}

// Deepgram's answer is a word list with start and end seconds; cues are word
// groups broken on a pause, at about 5 seconds or 14 words — the same shape
// the caption relay renders.
function cuesOf(words) {
  const cues = [];
  let group = [];
  const push = () => {
    if (!group.length) return;
    cues.push({ start_ms: Math.round(Number(group[0].start) * 1000), text: group.map((w) => w.punctuated_word ?? w.word).join(" ") });
    group = [];
  };
  for (const w of words ?? []) {
    const gap = group.length ? Number(w.start) - Number(group[group.length - 1].end) : 0;
    if (group.length >= 14 || (group.length && (gap > 0.7 || Number(w.start) - Number(group[0].start) > 5))) push();
    group.push(w);
  }
  push();
  return cues;
}

async function failJob(env, id, error) {
  await env.DB.prepare("UPDATE transcribe_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(error, Date.now(), id).run().catch(() => {});
}

async function runJob(env, job) {
  await env.DB.prepare("UPDATE transcribe_jobs SET status = 'running', updated_at = ? WHERE id = ?").bind(Date.now(), job.id).run().catch(() => {});
  const player = await playerFor(job.video_id);
  const audio = player && audioOf(player);
  if (!audio) return failJob(env, job.id, "audio_unavailable");
  let answer = null;
  try {
    const params = new URLSearchParams({ model: "nova-3", smart_format: "true", punctuate: "true", language: job.language || "multi" });
    const upstream = await fetch(audio.url, { headers: { "user-agent": PLAYER_CLIENTS[0].ua }, signal: AbortSignal.timeout(30000) });
    if (!upstream.ok || !upstream.body) return failJob(env, job.id, "audio_unavailable");
    const deepgram = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
      method: "POST",
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}`, "Content-Type": audio.mimeType.split(";")[0] },
      body: upstream.body,
    });
    if (!deepgram.ok) return failJob(env, job.id, "provider_error");
    answer = await deepgram.json().catch(() => null);
  } catch {
    return failJob(env, job.id, "provider_error");
  }
  const cues = cuesOf(answer?.results?.channels?.[0]?.alternatives?.[0]?.words);
  const title = String(player?.videoDetails?.title ?? job.title ?? "");
  await env.DB.prepare("UPDATE transcribe_jobs SET status = 'done', cues = ?, title = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(cues), title, Date.now(), job.id)
    .run()
    .catch(() => {});
}

export async function transcribePost(request, env, ctx) {
  if (!env.DEEPGRAM_API_KEY) return err(503, "deepgram_not_connected", "Transcribing videos without captions is not connected on this site yet.");
  if (!env.DB) return err(503, "not_connected", "The site's database is not connected yet.");
  const { session, entitlement } = await entitlementOf(request, env).catch(() => ({ session: null, entitlement: null }));
  if (!session) return err(401, "unauthenticated", "Sign in with Google to transcribe a video without captions.");
  if (limited(String(session.user_sub))) return err(429, "rate_limited", "Too many jobs started — wait a minute and try again.");
  let body = null;
  try { body = await request.json(); } catch {}
  const videoId = parseVideoId(body?.url);
  if (!videoId) return err(400, "invalid_url", "Give the link of a public YouTube video to transcribe.");
  const language = typeof body?.language === "string" && /^(multi|[a-z]{2}(-[A-Za-z]{2,4})?)$/.test(body.language) ? body.language : null;
  const tier = tierOf(entitlement);
  const limit = (PLAN_LIMITS[tier] ?? PLAN_LIMITS.free).transcription_minutes_per_month;
  if (!limit) return err(402, "upgrade_required", "Transcribing videos without captions is part of a paid plan — see the pricing page.", { tier });
  const meta = await loadTracks(videoId, AbortSignal.timeout(12000), env).catch(() => ({ status: "fetch_failed" }));
  if (meta.status === "unavailable") return err(404, "video_unavailable", "This video is private, age-restricted or gone.", { video_id: videoId });
  if (meta.status !== "ok" && meta.status !== "no_captions") return err(502, "provider_error", "YouTube did not answer. Try again.", { video_id: videoId });
  if (!(Number(meta.length) > 0)) return err(502, "provider_error", "The video's length is unknown — try again.", { video_id: videoId });
  // Each started minute counts against the tier's transcription minutes; the
  // estimate is the video's exact length.
  const minutes = Math.max(1, Math.ceil(Number(meta.length) / 60));
  const minutesEstimated = Math.round((Number(meta.length) / 60) * 100) / 100;
  const used = await minutesUsed(env, String(session.user_sub), entitlement);
  if (used + minutes > limit) {
    return err(429, "quota_exceeded", `This period's ${limit} transcription minutes are used up. The next period, or a bigger plan, brings more.`, {
      video_id: videoId,
      minutes_estimated: minutesEstimated,
      transcription_minutes_remaining: Math.max(0, limit - used),
    });
  }
  const id = `job_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const now = Date.now();
  const row = { id, account_id: String(session.user_sub), video_id: videoId, title: String(meta.title ?? ""), language, minutes, created_at: now, updated_at: now };
  await env.DB
    .prepare("INSERT INTO transcribe_jobs (id, account_id, video_id, title, language, minutes, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(row.id, row.account_id, row.video_id, row.title, row.language, row.minutes, "queued", row.created_at, row.updated_at)
    .run();
  ctx?.waitUntil?.(runJob(env, row).catch(() => {}));
  return json(200, {
    job_id: id,
    status: "queued",
    minutes_estimated: minutesEstimated,
    transcription_minutes_remaining: Math.max(0, limit - used - minutes),
    title: row.title,
  });
}

export async function transcribeJobGet(request, env) {
  if (!env.DEEPGRAM_API_KEY) return err(503, "deepgram_not_connected", "Transcribing videos without captions is not connected on this site yet.");
  if (!env.DB) return err(503, "not_connected", "The site's database is not connected yet.");
  const session = await sessionOf(request, env).catch(() => null);
  if (!session) return err(401, "unauthenticated", "Sign in with Google to read your transcription jobs.");
  const jobId = String(new URL(request.url).pathname.split("/")[3] ?? "");
  if (!/^job_[a-z0-9]{24}$/.test(jobId)) return err(404, "job_not_found", "No transcription job with this id.");
  const row = await env.DB
    .prepare("SELECT id, video_id, title, language, minutes, status, cues, error, created_at, updated_at FROM transcribe_jobs WHERE id = ? AND account_id = ?")
    .bind(jobId, String(session.user_sub))
    .first()
    .catch(() => null);
  if (!row) return err(404, "job_not_found", "No transcription job with this id.");
  let cues = [];
  if (row.status === "done" && typeof row.cues === "string") {
    try { cues = JSON.parse(row.cues); } catch {}
  }
  return json(200, {
    job_id: row.id,
    status: row.status,
    video_id: row.video_id,
    title: row.title ?? "",
    language: row.language ?? null,
    minutes: Number(row.minutes ?? 0),
    cues,
    error: row.error ?? null,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  });
}
