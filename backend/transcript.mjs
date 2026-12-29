// YouTube transcript relay: reads a public video's caption track and returns
// it as timestamped cues. Only the link leaves the visitor's browser; no video
// or audio is fetched or kept by this route.

import { recordTrialTask } from "./trial-task.mjs";

const ID = /^[a-zA-Z0-9_-]{11}$/;

export function parseVideoId(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  if (ID.test(raw)) return raw;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    const host = url.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, "");
    let id = null;
    if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0];
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else {
        const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
        if (m) id = m[1];
      }
    }
    return id && ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export const err = (status, error, message, extra = {}) => new Response(JSON.stringify({ error, message, ...extra }), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const ok = (body) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });

/** The JSON array or object that follows "key":, or null. */
export function findJson(text, key) {
  const at = text.indexOf(`"${key}"`);
  if (at < 0) return null;
  const m = /^"[^"]*"\s*:\s*([\[{])/.exec(text.slice(at));
  if (!m) return null;
  const open = at + m[0].length - 1;
  const close = m[1] === "[" ? "]" : "}";
  let depth = 0, inStr = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inStr) { if (ch === "\\") i++; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") { depth--; if (depth === 0) return text.slice(open, i + 1); }
  }
  return null;
}

const trackCacheKey = (videoId) => new Request(`https://www.youtube.com/.track-cache/${videoId}`);

// The app clients the player endpoint (InnerTube) is tried with, in order.
// Shared by the caption relay (loadTracksInner below) and the transcription
// jobs (backend/transcribe.mjs), so a client version changes once.
export const PLAYER_CLIENTS = [
  { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 35, osName: "Android", osVersion: "15", hl: "en", gl: "US" }, ua: "com.google.android.youtube/20.10.38 (Linux; U; Android 15; US) gzip", nameHeader: "3" },
  { client: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82", hl: "en", gl: "US" }, ua: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)", nameHeader: "5" },
  { client: { clientName: "ANDROID_VR", clientVersion: "1.57.29", deviceModel: "Quest 3", hl: "en", gl: "US" }, ua: "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12; en_US; Quest 3 Build/SQ3A.220605.009.A1) gzip" },
];
// The caption-track meta is cached for 7 days: it is stable for a published
// video, and a long TTL keeps a warmed row alive across a YouTube block window.
// The signed caption URLs inside the meta do expire — when a cue fetch fails on
// cached meta, handleTranscript drops the row so the next call re-reads fresh
// tracks instead of serving a dead one for the whole TTL.
const TRANSCRIPT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CUES_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function loadTracks(videoId, signal, env) {
  // YouTube's answer is intermittent from data-centre addresses and some Cloudflare
  // data centres are blocked outright for a while, so a warmed row in D1 (global,
  // not per-colo like caches.default) makes every later call for the video answer
  // without touching YouTube at all.
  if (env?.DB) {
    try {
      const row = await env.DB.prepare("SELECT meta, created_at FROM transcript_cache WHERE video_id = ?").bind(videoId).first();
      if (row && Date.now() - Number(row.created_at) < TRANSCRIPT_CACHE_TTL_MS) {
        const meta = JSON.parse(row.meta);
        // cached: true lets handleTranscript drop this row when its signed caption
        // URLs stop answering, instead of serving a dead meta for the whole TTL.
        return { ...meta, cached: true };
      }
    } catch {}
  }
  const meta = await loadTracksInner(videoId, signal);
  if (meta.status === "ok") {
    await caches.default.put(trackCacheKey(videoId), new Response(JSON.stringify(meta), {
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=21600" },
    })).catch(() => {});
    if (env?.DB) {
      try {
        await env.DB.prepare("INSERT INTO transcript_cache (video_id, meta, created_at) VALUES (?, ?, ?) ON CONFLICT(video_id) DO UPDATE SET meta = excluded.meta, created_at = excluded.created_at")
          .bind(videoId, JSON.stringify(meta), Date.now()).run();
      } catch {}
    }
  }
  return meta;
}
async function loadTracksInner(videoId, signal) {
  // The watch page served to a data-centre address carries no caption tracks; the
  // player endpoint (InnerTube) with an app client answers them for public videos.
  // YouTube blocks client versions over time, so try them in order and stop at the
  // first one that returns caption tracks.
  const CLIENTS = PLAYER_CLIENTS;
  let html = "";
  let playability = null;
  let title = "";
  let length = 0;
  // true once a response proves we actually read this video (a player answer
  // with status OK, or a real watch page carrying its title meta). Without it,
  // a missing captionTracks only means YouTube never answered, not that the
  // video has no captions.
  let answered = false;
  let fetched = false;
  // YouTube's answer per client is intermittent from data-centre addresses: the
  // same request can come back LOGIN_REQUIRED one call and OK the next, so give
  // the client rotation a second round before falling back to the watch page.
  for (let round = 0; round < 3 && !findJson(html, "captionTracks"); round++) {
    if (round) await new Promise((r) => setTimeout(r, 400));
    for (const c of CLIENTS) {
    const headers = { "Content-Type": "application/json", "User-Agent": c.ua, "Accept-Language": "en-US,en;q=0.9" };
    if (c.nameHeader) headers["X-Youtube-Client-Name"] = c.nameHeader;
    if (c.nameHeader) headers["X-Youtube-Client-Version"] = c.client.clientVersion;
    try {
      const player = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST", headers, signal,
        body: JSON.stringify({ context: { client: c.client }, videoId, contentCheckOk: true, racyCheckOk: true }),
      });
      fetched = true;
      if (!player.ok) continue;
      const j = await player.json();
      const status = j.playabilityStatus?.status;
      const tracks = j.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      title = j.videoDetails?.title || title;
      length = Number(j.videoDetails?.lengthSeconds || 0) || length;
      if (tracks?.length) { html = JSON.stringify(j); playability = JSON.stringify(j.playabilityStatus || null); break; }
      if (status === "ERROR" || status === "UNPLAYABLE" || status === "PRIVATE") return { status: "unavailable" };
      if (status === "OK") answered = true;
    } catch (e) { if (signal?.aborted) throw e; }
    }
  }
  if (!findJson(html, "captionTracks")) {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}&has_verified=1&hl=en`, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9" }, signal,
    });
    if (!res.ok && !fetched) return { status: "fetch_failed" };
    if (res.ok) {
      const page = await res.text();
      if (findJson(page, "captionTracks")) {
        html = page;
        playability = findJson(page, "playabilityStatus");
      }
      title = (page.match(/<meta name="title" content="([^"]*)"/) || [])[1] || title;
      length = Number((page.match(/"lengthSeconds":"(\d+)"/) || [])[1] || length);
      if (title) answered = true;
    }
  }
  if (playability && /"status":\s*"(ERROR|UNPLAYABLE|LOGIN_REQUIRED|PRIVATE)"/.test(playability)) return { status: "unavailable" };
  const raw = findJson(html, "captionTracks");
  if (!raw) {
    // A caption-less video always comes with its title from a real answer. If
    // YouTube never answered at all (blocked or consent page), say so instead
    // of claiming the video has no captions.
    if (answered) return { status: "no_captions", title: decode(title), length };
    return { status: "fetch_failed", title: decode(title), length };
  }
  let tracks;
  try { tracks = JSON.parse(raw); } catch { return { status: "no_captions", title: decode(title), length }; }
  const list = tracks.map((t, i) => ({
    baseUrl: t.baseUrl, language: String(t.languageCode || "und"), kind: t.kind === "asr" ? "auto" : "manual",
    name: decode(String(t.name?.simpleText ?? (Array.isArray(t.name?.runs) ? t.name.runs.map((r) => r.text).join("") : t.languageCode || "Track"))), index: i,
  }));
  return { status: "ok", title: decode(title), length, tracks: list };
}

const decode = (s) => { try { return JSON.parse(`"${s.replace(/"/g, '\\"')}"`); } catch { return s; } };

export function toSrt(cues) {
  const ts = (ms) => { const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, r = Math.floor(ms % 1000);
    return `${pad(h)}:${pad(m)}:${pad(s)},${String(r).padStart(3, "0")}`; };
  return cues.map((c, i) => `${i + 1}\n${ts(c.start_ms)} --> ${ts(c.end_ms)}\n${c.text}\n`).join("\n");
}
export function toVtt(cues) {
  const ts = (ms) => { const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${pad(h)}:${pad(m)}:${pad(s)}.${String(Math.floor(ms % 1000)).padStart(3, "0")}`; };
  return `WEBVTT\n\n${cues.map((c) => `${ts(c.start_ms)} --> ${ts(c.end_ms)}\n${c.text}\n`).join("\n")}`;
}
export function toTxt(cues) { return cues.map((c) => `[${stamp(c.start_ms)}] ${c.text}`).join("\n"); }
export function stamp(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}
const pad = (n) => String(n).padStart(2, "0");

export function cuesFromJson3(events) {
  const cues = [];
  for (const e of events || []) {
    const text = (e.segs || []).map((s) => s.utf8).join("").replace(/\n/g, " ").replace(/\s+/g, " ").trim();
    if (text) cues.push({ start_ms: e.tStartMs, end_ms: e.tStartMs + Math.max(700, Number(e.dDurationMs) || 0), text });
  }
  // Merge the word-level pieces auto captions arrive in, so each cue is a sentence.
  const merged = [];
  for (const c of cues) {
    const last = merged[merged.length - 1];
    if (last && last.text.length < 180 && !/[.!?]$/.test(last.text) && c.start_ms - last.end_ms < 2500) {
      last.text = `${last.text} ${c.text}`; last.end_ms = c.end_ms;
    } else merged.push({ ...c });
  }
  return merged;
}

export function withTrack(baseUrl, format) {
  const u = new URL(baseUrl);
  u.searchParams.set("fmt", format);
  return u.toString();
}

// The server's own trial-task settlement: one aggregate row per logical
// transcript job, written from the server's final decision, never from the
// browser path (site-api's /api/_site/events already refuses the name there).
// Access records the entitlement actually consumed by this route — the tool
// reserves no plan entitlement, so a delivery consumes free access; it is
// never read from the visitor's current plan, the price or the page's claims.
// There is no numeric 30-day free limit (the free tool is unlimited per its
// pricing copy), no paid upstream and no prior continuous accounting, so
// allowance, costMicros and coveredFrom stay unset (null) rather than estimated.
function settleTrialTask(env, ctx, request, jobId, outcome) {
  const probe = request.headers.get("x-shipsite-probe") === "1" || request.headers.has("x-shipsite-qa-visit");
  const task = {
    projectId: env?.SHIPSITE_PROJECT_ID,
    jobId,
    outcome,
    completedAt: new Date().toISOString(),
    // First-party aggregate measurement: the site's policy (site-config
    // runtimePrivacy, requiresConsent:false) runs analytics in aggregate mode
    // with no consent gate; nothing here reads or stores an identifier.
    analyticsAllowed: true,
    production: env?.SHIPSITE_ENVIRONMENT === "production",
    realVisitor: !probe,
    probe,
    access: "free",
    hit: false,
  };
  const write = env?.DB ? recordTrialTask(env.DB, task).catch(() => false) : Promise.resolve(false);
  if (ctx?.waitUntil) { ctx.waitUntil(write); return write; }
  return write;
}

export async function handleTranscript(request, env, ctx, { limited } = { limited: false }) {
  const url = new URL(request.url);
  // One trial_task row per logical job: the id is minted once per request and
  // reused by every settlement of the same job, so a replayed settlement is
  // deduplicated by the row's INSERT OR IGNORE. Internal retries (client
  // rotation, the second cue fetch) stay inside this one request.
  const videoId = parseVideoId(url.searchParams.get("url") ?? url.searchParams.get("v"));
  const jobId = `transcript:${videoId ?? "invalid"}:${url.searchParams.get("lang") ?? ""}:${url.searchParams.get("kind") ?? ""}:${crypto.randomUUID().slice(0, 12)}`;
  let response;
  if (limited) response = err(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  else {
    try { response = await transcriptResponse(request, env, url, videoId); }
    catch { response = err(502, "provider_error", "YouTube did not answer. Try again."); }
  }
  const settled = settleTrialTask(env, ctx, request, jobId, response.status === 200 ? "ok" : "error");
  if (!ctx?.waitUntil) await settled;
  return response;
}

async function transcriptResponse(request, env, url, videoId) {
  if (!videoId) return err(400, "invalid_url", "Paste a YouTube link");
  const meta = await loadTracks(videoId, AbortSignal.timeout(12000), env).catch(() => ({ status: "fetch_failed" }));
  if (meta.status === "no_captions") return err(404, "no_captions", "This video has no captions.", { video_id: videoId, title: meta.title || "" });
  if (meta.status !== "ok") return err(502, meta.status === "unavailable" ? "video_unavailable" : "provider_error", meta.status === "unavailable" ? "This video is private, age-restricted or gone." : "YouTube did not answer. Try again.");
  const want = url.searchParams.get("lang");
  const track = meta.tracks.find((t) => t.language === want && t.kind === (url.searchParams.get("kind") || t.kind)) || meta.tracks.find((t) => t.language === want)
    || meta.tracks.find((t) => t.kind === "manual") || meta.tracks[0];
  let cues = [];
  try {
    const cueUrl = withTrack(track.baseUrl, "json3");
    const cueCache = caches.default;
    const hit = await cueCache.match(cueUrl).catch(() => null);
    if (hit) {
      cues = (await hit.json()).events || [];
      // Write through: a colo hit must keep the global D1 row warm too, so a
      // video warmed in one colo answers from D1 everywhere else.
      if (cues.length && env?.DB) {
        try {
          await env.DB.prepare("INSERT INTO transcript_cues (video_id, language, kind, cues, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(video_id, language, kind) DO UPDATE SET cues = excluded.cues, created_at = excluded.created_at")
            .bind(videoId, track.language, track.kind, JSON.stringify(cues), Date.now()).run();
        } catch {}
      }
    }
    if (!cues.length && env?.DB) {
      // caches.default is per colo, and a colo YouTube blocks would miss it on
      // every call. The D1 row is global, so a warmed video answers everywhere.
      try {
        const row = await env.DB.prepare("SELECT cues, created_at FROM transcript_cues WHERE video_id = ? AND language = ? AND kind = ?")
          .bind(videoId, track.language, track.kind).first();
        if (row && Date.now() - Number(row.created_at) < CUES_CACHE_TTL_MS) cues = JSON.parse(row.cues);
      } catch {}
    }
    if (!cues.length) {
      const cueFetch = async () => {
        const res = await fetch(cueUrl, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) throw new Error(`http${res.status}`);
        return cuesFromJson3((await res.json()).events);
      };
      let events = [];
      for (let i = 0; i < 2 && !events.length; i++) events = await cueFetch().catch(() => []);
      cues = events;
      if (events.length) {
        await cueCache.put(cueUrl, new Response(JSON.stringify({ events }), {
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
        })).catch(() => {});
        if (env?.DB) {
          try {
            await env.DB.prepare("INSERT INTO transcript_cues (video_id, language, kind, cues, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(video_id, language, kind) DO UPDATE SET cues = excluded.cues, created_at = excluded.created_at")
              .bind(videoId, track.language, track.kind, JSON.stringify(events), Date.now()).run();
          } catch {}
        }
      } else if (meta.cached && env?.DB) {
        // The cached track meta's signed caption URLs have expired (or its colo is
        // blocked): drop the row so the next call re-reads fresh tracks.
        try { await env.DB.prepare("DELETE FROM transcript_cache WHERE video_id = ?").bind(videoId).run(); } catch {}
      }
    }
  } catch { cues = []; }
  if (!cues.length) return err(502, "empty_track", "The caption track came back empty. Try another track.", { video_id: videoId, title: meta.title, tracks: meta.tracks.map(({ baseUrl, ...t }) => t) });
  return ok({ video_id: videoId, title: meta.title, duration_seconds: meta.length, tracks: meta.tracks.map(({ baseUrl, ...t }) => t), track: { language: track.language, kind: track.kind, name: track.name }, cues });
}
