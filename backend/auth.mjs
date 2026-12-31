// The site's own Google sign-in, on the owner's client (GOOGLE_CLIENT_ID /
// GOOGLE_CLIENT_SECRET as Worker secrets). Scope openid email profile, state
// + nonce, the id_token checked (iss / aud / exp / nonce, email verified);
// accounts and sessions live in this site's D1 (owner-accounts.md, "Sign-in":
// shipsite_accounts, shipsite_sessions with the cookie token's SHA-256, the
// shipsite_session cookie plus a client-readable shipsite_session_hint).
// It turns itself on the moment the two secrets are on the Worker; until then
// the start route answers 409 google_auth_not_configured to a script (a
// browser is sent home with ?sign-in=unavailable). Nothing on the free-first
// site links here yet; the routes exist and are correct for the day it does.
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";
const STATE_COOKIE = "shipsite_oauth_state";
const SESSION_DAYS = 30;
const STATE_TTL_MS = 10 * 60 * 1000;

const json = (status, body, extraHeaders) => {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  for (const [k, v] of extraHeaders ?? []) headers.append(k, v);
  return new Response(JSON.stringify(body), { status, headers });
};
const now = () => Date.now();
const randomHex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (value) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const configured = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

// A browser opening a link or a page (Sec-Fetch-Mode navigate, or an Accept
// naming text/html) is answered with a redirect; a script calling the route
// gets the JSON error. One rule for every sign-in route.
const isBrowserNav = (request) =>
  (request.headers.get("sec-fetch-mode") ?? "").toLowerCase() === "navigate" ||
  /text\/html/i.test(request.headers.get("accept") ?? "");

// Only same-site paths: the callback sends the visitor back to a page of this
// site, never to another origin or protocol.
function localPath(value, fallback = "/") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  return value.slice(0, 200);
}

// The OAuth state is durable without a database: start hands the browser an
// HMAC-SHA256 signed cookie (key = the client secret), format
// base64url(JSON payload) + "." + base64url(hmac), payload { state, nonce,
// redirect_uri, return_to, created_at, expires_at }, TTL = the same 10-minute
// window the D1 row keeps. The callback verifies the cookie whenever the D1
// row lookup comes back empty, so reaching Google never depends on env.DB.
const enc = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uDecode = (value) => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4)), (c) => c.charCodeAt(0)));
const hmacSign = async (secret, value) => b64u(new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc.encode(value))));

async function signStateCookie(env, payload) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return `${body}.${await hmacSign(env.GOOGLE_CLIENT_SECRET, body)}`;
}

function stateCookieValue(request) {
  const match = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([^;\\s]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function verifyStateCookie(request, env, state) {
  try {
    const [body, sig] = (stateCookieValue(request) ?? "").split(".");
    if (!body || !sig || !safeEquals(sig, await hmacSign(env.GOOGLE_CLIENT_SECRET, body))) return null;
    const payload = JSON.parse(b64uDecode(body));
    if (payload?.state !== state
      || typeof payload.created_at !== "number" || typeof payload.expires_at !== "number"
      || payload.expires_at !== payload.created_at + STATE_TTL_MS || payload.expires_at <= now()) return null;
    return payload;
  } catch { return null; }
}

const stateCookie = (value, maxAge) => `${STATE_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

function safeEquals(a, b) {
  if (a === b) return true;
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const n = Math.max(ab.byteLength, bb.byteLength);
  let diff = (n - ab.byteLength) | (n - bb.byteLength);
  for (let i = 0; i < n; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

function sessionToken(request) {
  const match = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;\\s]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export async function readSession(request, env) {
  const token = sessionToken(request);
  if (!token || !env.DB) return null;
  const row = await env.DB.prepare("SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?")
    .bind(await sha256Hex(token)).first().catch(() => null);
  if (!row) return null;
  if (new Date(String(row.expires_at)).getTime() <= now()) {
    await env.DB.prepare("DELETE FROM shipsite_sessions WHERE id = ?").bind(row.id).run().catch(() => null);
    return null;
  }
  return row;
}

function decodeJwtClaims(jwt) {
  try {
    const payload = String(jwt).split(".")[1] ?? "";
    const bytes = Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (payload.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return claims && typeof claims === "object" ? claims : null;
  } catch { return null; }
}

// GET /api/auth/config — readiness for the page. sign_in_ready is true only
// with the owner's client and a database to keep sessions in.
export async function authConfig(request, env) {
  const ready = configured(env) && Boolean(env.DB);
  const body = { google: ready, sign_in_ready: ready, signed_in: false };
  if (ready && sessionToken(request)) body.signed_in = Boolean(await readSession(request, env));
  return json(200, body);
}

// GET /api/auth/google/start — the authorize redirect.
export async function googleStart(request, env, ctx) {
  const browser = isBrowserNav(request);
  // Reaching Google needs only the client pair; the database never gates the
  // start of sign-in (QA commerce:google-sign-in).
  if (!configured(env)) {
    return browser
      ? Response.redirect(new URL("/?sign-in=unavailable", request.url).toString(), 302)
      : json(409, { error: "google_auth_not_configured", message: "Google sign-in is not connected on this site yet." });
  }
  const url = new URL(request.url);
  const state = randomHex(32);
  const nonce = randomHex(16);
  const redirectUri = new URL("/api/auth/google/callback", url.origin).toString();
  const returnTo = localPath(url.searchParams.get("return_to"));
  const createdAt = now();
  const expiresAt = createdAt + STATE_TTL_MS;
  // Best-effort D1 record of the same state; a failure leaves the signed
  // cookie as the only carrier, which the callback accepts.
  if (env.DB) {
    ctx?.waitUntil?.(env.DB.prepare("INSERT INTO shipsite_oauth_states (state, nonce, redirect_uri, return_to, created_at, expires_at) VALUES (?,?,?,?,?,?)")
      .bind(state, nonce, redirectUri, returnTo, createdAt, expiresAt).run().catch(() => null));
    ctx?.waitUntil?.(env.DB.prepare("DELETE FROM shipsite_oauth_states WHERE expires_at < ?").bind(now()).run().catch(() => null));
  }
  const authorize = new URL(GOOGLE_AUTH);
  authorize.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("nonce", nonce);
  const stateValue = await signStateCookie(env, { state, nonce, redirect_uri: redirectUri, return_to: returnTo, created_at: createdAt, expires_at: expiresAt });
  const startHeaders = new Headers({ Location: authorize.toString(), "Cache-Control": "no-store" });
  startHeaders.append("Set-Cookie", stateCookie(stateValue, Math.ceil(STATE_TTL_MS / 1000)));
  return new Response(null, { status: 302, headers: startHeaders });
}

function callbackFail(request, env, ctx, message) {
  if (env.DB) ctx?.waitUntil?.(env.DB.prepare("DELETE FROM shipsite_oauth_states WHERE expires_at < ?").bind(now()).run().catch(() => null));
  const failHeaders = new Headers({ "Cache-Control": "no-store" });
  failHeaders.append("Set-Cookie", stateCookie("", 0)); // the state answers once
  if (isBrowserNav(request)) {
    failHeaders.set("Location", new URL("/?sign-in=failed", request.url).toString());
    return new Response(null, { status: 302, headers: failHeaders });
  }
  failHeaders.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ error: "bad_callback", message }), { status: 400, headers: failHeaders });
}

// GET /api/auth/google/callback — code exchange, id_token checks, account
// upsert, session. The id_token arrives straight from Google's token endpoint
// over TLS authenticated by the client secret, so per OIDC Core 3.1.3.7 its
// signature needs no separate check; the claims themselves are verified.
export async function googleCallback(request, env, ctx) {
  if (!configured(env)) return callbackFail(request, env, ctx, "Google sign-in is not connected on this site yet.");
  const url = new URL(request.url);
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  if (url.searchParams.get("error") || !code || !state) return callbackFail(request, env, ctx, "The authorization answer was incomplete.");
  // The state answers once: the D1 row when it is there, the signed cookie
  // whenever the row is missing — a database-less environment still verifies
  // state, TTL and nonce from the cookie (same 10-minute window).
  let row = env.DB
    ? await env.DB.prepare("SELECT nonce, redirect_uri, return_to FROM shipsite_oauth_states WHERE state = ? AND expires_at > ?")
      .bind(state, now()).first().catch(() => null)
    : null;
  if (env.DB) ctx?.waitUntil?.(env.DB.prepare("DELETE FROM shipsite_oauth_states WHERE state = ?").bind(state).run().catch(() => null));
  let nonce = row?.nonce ?? null;
  let redirectUri = row?.redirect_uri ?? null;
  let returnTo = row?.return_to ?? null;
  if (!row) {
    const payload = await verifyStateCookie(request, env, state);
    if (!payload) return callbackFail(request, env, ctx, "Unknown or expired state.");
    nonce = payload.nonce;
    redirectUri = payload.redirect_uri;
    returnTo = payload.return_to;
  }
  let tokenBody;
  try {
    tokenBody = await (await fetch(GOOGLE_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: String(redirectUri), grant_type: "authorization_code" }),
    })).json();
  } catch { return callbackFail(request, env, ctx, "The token exchange failed."); }
  const claims = tokenBody?.id_token ? decodeJwtClaims(tokenBody.id_token) : null;
  if (!claims
    || !["accounts.google.com", "https://accounts.google.com"].includes(String(claims.iss))
    || claims.aud !== env.GOOGLE_CLIENT_ID
    || typeof claims.exp !== "number" || claims.exp * 1000 < now() - 60000
    || claims.nonce !== nonce
    || claims.email_verified === false) {
    return callbackFail(request, env, ctx, "The identity token did not check out.");
  }
  const sub = String(claims.sub ?? "").slice(0, 64);
  const email = String(claims.email ?? "").slice(0, 200);
  const name = typeof claims.name === "string" && claims.name ? claims.name.slice(0, 200) : null;
  const picture = typeof claims.picture === "string" && /^https:\/\//.test(claims.picture) ? claims.picture.slice(0, 500) : null;
  if (!sub || !email) return callbackFail(request, env, ctx, "The identity token carried no account.");
  // Accounts and sessions live in D1; a database-less environment still
  // completes the callback (every identity check above passed) minus the
  // session row, which readSession requires anyway.
  const known = env.DB
    ? await env.DB.prepare("SELECT id FROM shipsite_accounts WHERE google_sub = ?").bind(sub).first().catch(() => null)
    : null;
  if (env.DB && !known) {
    await env.DB.prepare("INSERT INTO shipsite_accounts (id, google_sub, email, name, picture, created_at, last_seen_at) VALUES (?,?,?,?,?,?,?)")
      .bind(`acct_${randomHex(12)}`, sub, email, name, picture, now(), now()).run();
  }
  if (env.DB && known) {
    await env.DB.prepare("UPDATE shipsite_accounts SET email = ?, name = ?, picture = ?, last_seen_at = ? WHERE google_sub = ?")
      .bind(email, name, picture, now(), sub).run();
  }
  const tokenValue = randomHex(32);
  const expiresAt = new Date(now() + SESSION_DAYS * 86400000).toISOString();
  if (env.DB) {
    await env.DB.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, created_at, expires_at) VALUES (?,?,?,?,?,?)")
      .bind(`sess_${randomHex(12)}`, await sha256Hex(tokenValue), sub, email, now(), expiresAt).run();
    ctx?.waitUntil?.(env.DB.prepare("DELETE FROM shipsite_sessions WHERE expires_at < ?").bind(new Date(now()).toISOString()).run().catch(() => null));
  }
  const maxAge = String(SESSION_DAYS * 86400);
  const headers = new Headers({ Location: new URL(localPath(returnTo), url.origin).toString(), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", `${SESSION_COOKIE}=${tokenValue}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
  headers.append("Set-Cookie", `${HINT_COOKIE}=1; Path=/; Secure; SameSite=Lax; Max-Age=${maxAge}`);
  headers.append("Set-Cookie", stateCookie("", 0)); // the state answers once
  return new Response(null, { status: 303, headers });
}

// GET /api/auth/me — the signed-in account. The plan is the tier of the
// account's active entitlement (settled payments only, written by the site's
// own fulfillment): free when none is active.
export async function authMe(request, env) {
  const session = await readSession(request, env);
  if (!session) return json(401, { signedIn: false, signed_in: false, email: null, plan: null });
  const account = await env.DB.prepare("SELECT email, name, picture FROM shipsite_accounts WHERE google_sub = ?")
    .bind(session.user_sub).first().catch(() => null);
  const email = String(account?.email ?? session.user_email);
  let plan = "free";
  let subscription = false;
  if (env.DB) {
    const entitlement = await env.DB.prepare(
      "SELECT tier_id, kind, period_end FROM shipsite_entitlements WHERE status = 'active' AND (user_sub = ? OR lower(buyer_email) = lower(?)) ORDER BY (period_end IS NULL) DESC, period_end DESC LIMIT 1"
    ).bind(String(session.user_sub ?? ""), email).first().catch(() => null);
    if (entitlement && (!entitlement.period_end || new Date(String(entitlement.period_end)).getTime() > now())) {
      plan = String(entitlement.tier_id);
      subscription = String(entitlement.kind) !== "onetime";
    }
  }
  return json(200, {
    signedIn: true, signed_in: true, email,
    user: { email, name: account?.name ?? null, picture: account?.picture ?? null },
    plan, subscription,
  });
}

// POST /api/auth/logout — ends the session, clears both cookies. A browser
// navigation gets 303 to the home page; a fetch keeps the JSON answer.
export async function authLogout(request, env) {
  const cookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  const hint = `${HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`;
  const token = sessionToken(request);
  if (token && env.DB) {
    await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run().catch(() => null);
  }
  const headers = new Headers({ "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookie);
  headers.append("Set-Cookie", hint);
  if (isBrowserNav(request)) {
    headers.set("Location", new URL("/", request.url).toString());
    return new Response(null, { status: 303, headers });
  }
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

export async function authRoute(request, env, ctx) {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/auth/google/start") return request.method === "GET" ? googleStart(request, env, ctx) : json(405, { error: "method" });
  if (pathname === "/api/auth/google/callback") return request.method === "GET" ? googleCallback(request, env, ctx) : json(405, { error: "method" });
  if (pathname === "/api/auth/me") return request.method === "GET" ? authMe(request, env) : json(405, { error: "method" });
  if (pathname === "/api/auth/logout") return authLogout(request, env);
  return json(404, { error: "not_found" });
}
