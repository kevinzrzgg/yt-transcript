// The site's own selling, on the owner's payment platform (Waffo).
// The Worker picks its keys by the environment it runs in: the preview
// charges with the PAYMENT_TEST_* keys and the test products of this site's
// own store; production charges with the live PAYMENT_* keys. A checkout is
// persisted as an opaque order bound to the buyer (or guest session),
// project, store, tier and approved amount before the visitor leaves for the
// cashier; the entitlement is granted once per (store, mode, order), after
// the provider itself confirms the payment (server-side probe on return, or
// the signed webhook at go-live).
import { readSession } from "./auth.mjs";
import { verifyWebhook } from "@waffo/pancake-ts";

const enc = new TextEncoder();
const WAFFO_BASE = "https://api.waffo.ai";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const isBrowserNav = (request) => (request.headers.get("Accept") ?? "").includes("text/html") || request.headers.get("Sec-Fetch-Mode") === "navigate";
const publicBase = (request, env) => (env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/+$/, "");

// The pricing contract's tiers: amount, period, and what a grant lasts.
const PLANS = {
  "pro": { kind: "subscription", amountUsd: "7.00", trial: true, days: 32 },
  "pro-annual": { kind: "subscription", amountUsd: "70.00", trial: false, days: 370 },
  "studio": { kind: "subscription", amountUsd: "18.00", trial: false, days: 32 },
  "studio-annual": { kind: "subscription", amountUsd: "180.00", trial: false, days: 370 },
  "minutes-pass": { kind: "onetime", amountUsd: "15.00", trial: false, days: 31 },
};
const PRODUCT_VAR = {
  "pro": "WAFFO_PRODUCT_PRO",
  "pro-annual": "WAFFO_PRODUCT_PRO_ANNUAL",
  "studio": "WAFFO_PRODUCT_STUDIO",
  "studio-annual": "WAFFO_PRODUCT_STUDIO_ANNUAL",
  "minutes-pass": "WAFFO_PRODUCT_MINUTES_PASS",
};
// A tier's intro offer (pro's first month at $1.39) is priced on the product
// itself as a trial cycle, so the cashier enforces it, not our code.
const AMOUNTS_OK = { "pro": ["1.39", "7.00"] };

function credentials(env) {
  const mode = env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test";
  const merchant = mode === "live" ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID;
  const raw = String((mode === "live" ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY) ?? "");
  const privateKey = raw.includes("-----") ? raw.replace(/\\n/g, "\n").trim() : raw;
  return { mode, merchant: merchant ?? null, privateKey: privateKey || null };
}

function products(env) {
  const out = {};
  for (const [tier, varName] of Object.entries(PRODUCT_VAR)) if (env[varName]) out[tier] = env[varName];
  return out;
}

export function payStatus(env) {
  const { mode, merchant, privateKey } = credentials(env);
  const keysBound = Boolean(merchant && privateKey);
  const productMap = products(env);
  const every = Object.keys(PLANS).every((t) => Boolean(productMap[t]));
  return { keysBound, mode, project: env.SHIPSITE_PROJECT_ID ?? null, products: productMap, ready: keysBound && every };
}

const b64buf = (buf) => { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const b64arr = (s) => Uint8Array.from(atob(String(s).replace(/\s+/g, "")), (c) => c.charCodeAt(0));
const pemBody = (pem) => pem.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
const importSignKey = (pem) => crypto.subtle.importKey("pkcs8", b64arr(pemBody(pem)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);

async function waffo(env, path, payload, opts = {}) {
  const { merchant, privateKey } = credentials(env);
  if (!merchant || !privateKey) return { status: 0, errors: [{ message: "keys_missing" }] };
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const digest = b64buf(await crypto.subtle.digest("SHA-256", enc.encode(body)));
  const canonical = `POST\n${path}\n${timestamp}\n${digest}`;
  const signature = b64buf(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importSignKey(privateKey), enc.encode(canonical)));
  const headers = { "Content-Type": "application/json", "X-Merchant-Id": merchant, "X-Timestamp": timestamp, "X-Signature": signature };
  if (opts.idempotencyKey) headers["X-Idempotency-Key"] = opts.idempotencyKey;
  const res = await fetch(WAFFO_BASE + path, { method: "POST", headers, body });
  const answer = await res.json().catch(() => ({}));
  return { status: res.status, data: answer?.data ?? null, errors: Array.isArray(answer?.errors) ? answer.errors : [] };
}

async function sessionOf(request, env) {
  try { return await readSession(request, env); } catch { return null; }
}

const FREE_PLAN = { tier: "free", videos_per_month: 300, videos_remaining: null, transcription_minutes_per_month: 0, transcription_minutes_remaining: 0, playlists_per_month: 0, renews_at: null };

export async function payPlan(request, env, ctx) {
  if (!env.DB) return json(200, FREE_PLAN);
  const sess = await sessionOf(request, env);
  const userSub = sess?.user_sub ?? null;
  const email = sess?.user_email ?? sess?.email ?? null;
  if (!userSub && !email) return json(200, FREE_PLAN);
  const row = await env.DB.prepare(
    "SELECT * FROM shipsite_entitlements WHERE status = 'active' AND ((user_sub IS NOT NULL AND user_sub = ?) OR (buyer_email IS NOT NULL AND buyer_email = ?)) AND (period_end IS NULL OR period_end > ?) ORDER BY granted_at DESC LIMIT 1"
  ).bind(userSub ?? "", email ?? "", Date.now()).first().catch(() => null);
  if (!row) return json(200, FREE_PLAN);
  return json(200, { ...FREE_PLAN, tier: row.tier, renews_at: row.period_end ? new Date(row.period_end).toISOString() : null });
}

export async function payCheckout(request, env, ctx) {
  const plan = new URL(request.url).searchParams.get("plan") ?? "";
  const def = PLANS[plan];
  const st = payStatus(env);
  const base = publicBase(request, env);
  if (!def || !st.ready || !st.products[plan]) {
    // The plan is not on sale yet: a click lands on a page that says so in
    // plain words; the page's own fetch calls keep the JSON answer.
    if (isBrowserNav(request)) return Response.redirect(`${base}/pricing/?checkout=unavailable${plan ? `&plan=${encodeURIComponent(plan)}` : ""}`, 302);
    return json(503, { error: "not_connected", message: "This plan is not on sale yet." });
  }
  const sess = await sessionOf(request, env);
  const userSub = sess?.user_sub ?? null;
  const email = sess?.user_email ?? sess?.email ?? null;
  const orderId = `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  if (env.DB) {
    await env.DB.prepare(
      "INSERT INTO shipsite_orders (id, store, mode, tier, kind, amount_usd, currency, user_sub, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind(orderId, env.WAFFO_STORE_ID ?? null, st.mode, plan, def.kind, def.amountUsd, "USD", userSub, "pending", Date.now()).run().catch(() => null);
  }
  const params = {
    productId: st.products[plan],
    currency: "USD",
    orderMerchantExternalId: orderId,
    successUrl: `${base}/api/pay/return?order=${orderId}`,
    metadata: { shipsite_project_id: env.SHIPSITE_PROJECT_ID, shipsite_tier_id: plan, order_id: orderId },
  };
  if (email) params.buyerEmail = email;
  if (def.trial) params.withTrial = true;
  const res = await waffo(env, "/v1/actions/checkout/create-session", params, { idempotencyKey: `checkout-${orderId}` });
  const checkoutUrl = res.data?.checkoutUrl ?? res.data?.url ?? null;
  if (!res.status || res.status >= 400 || !checkoutUrl) {
    if (isBrowserNav(request)) return Response.redirect(`${base}/pricing/?checkout=unavailable`, 302);
    return json(503, { error: "checkout_failed", message: "The cashier could not be opened. Try again." });
  }
  if (env.DB && res.data?.sessionId) {
    await env.DB.prepare("UPDATE shipsite_orders SET session_id = ? WHERE id = ?").bind(res.data.sessionId, orderId).run().catch(() => null);
  }
  if (isBrowserNav(request)) return Response.redirect(checkoutUrl, 302);
  return new Response(JSON.stringify({ redirect: checkoutUrl, sessionId: res.data.sessionId ?? null }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Shipsite-Checkout": "inline-v1" },
  });
}

// The visitor is back from the cashier. The success URL alone proves nothing:
// ask the provider itself, with this environment's own credentials, whether
// this exact session was paid, then grant once.
export async function payReturn(request, env, ctx) {
  const order = new URL(request.url).searchParams.get("order") ?? "";
  const base = publicBase(request, env);
  const row = env.DB && order ? await env.DB.prepare("SELECT * FROM shipsite_orders WHERE id = ?").bind(order).first().catch(() => null) : null;
  if (!row || !PLANS[row.tier]) return Response.redirect(`${base}/pricing/?checkout=unknown`, 302);
  if (row.status !== "pending") return Response.redirect(`${base}/pricing/?checkout=complete`, 302);
  let paid = false;
  if (row.session_id) {
    const probe = await waffo(env, "/v1/actions/checkout/session/expire", { checkoutSessionId: row.session_id });
    const codes = probe.errors.map((e) => String(e?.message ?? ""));
    if (codes.some((c) => c.includes("SESSION_COMPLETED"))) paid = true;
    else if (codes.some((c) => c.includes("PAYMENT_IN_FLIGHT") || c.includes("SYNC_IN_PROGRESS"))) {
      return Response.redirect(`${base}/pricing/?checkout=pending`, 302);
    }
  }
  if (paid) {
    const granted = await grant(env, row, {});
    await env.DB.prepare("UPDATE shipsite_orders SET status = ? WHERE id = ?").bind(granted ? "granted" : "paid", row.id).run().catch(() => null);
  }
  return Response.redirect(`${base}/pricing/?checkout=${paid ? "complete" : "pending"}`, 302);
}

// One grant per (store, mode, order): INSERT OR IGNORE under the unique index.
async function grant(env, row, opts) {
  if (!env.DB) return false;
  const def = PLANS[row.tier];
  const now = Date.now();
  const id = `ent_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO shipsite_entitlements (id, order_id, store, mode, tier, kind, user_sub, buyer_email, status, provider_order_id, period_start, period_end, granted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(id, row.id, row.store ?? env.WAFFO_STORE_ID ?? "", row.mode, row.tier, def.kind, row.user_sub ?? null, row.buyer_email ?? null, "active", opts.providerOrderId ?? null, now, now + def.days * 86400000, now).run().catch(() => null);
  return Boolean(res?.success && res?.meta?.changes !== 0);
}

const record = (env, ctx, name, path, props) => {
  if (!env.DB) return;
  ctx.waitUntil(env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, name, path, JSON.stringify(props), Date.now(), null, Date.now()).run().catch(() => null));
};

export async function payWebhook(request, env, ctx) {
  const raw = await request.text();
  const header = request.headers.get("X-Waffo-Signature") ?? "";
  const { mode } = credentials(env);
  let event = null;
  try { event = verifyWebhook(raw, header, { environment: mode === "live" ? "prod" : "test" }); } catch { event = null; }
  if (!event) return json(401, { error: "invalid_signature" });
  const type = String(event.eventType ?? event.type ?? "");
  const data = (event.data && typeof event.data === "object") ? event.data : {};
  if (!env.DB) return json(200, { ok: true });
  // Find this site's own order: by the external id we set, then by session.
  let row = null;
  const ref = data.metadata?.order_id ?? data.orderMerchantExternalId ?? data.externalId;
  if (ref) row = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE id = ?").bind(String(ref)).first().catch(() => null);
  if (!row && data.checkoutSessionId) row = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE session_id = ?").bind(String(data.checkoutSessionId)).first().catch(() => null);
  if (!row) return json(200, { ok: true, ignored: true });
  if (data.checkoutSessionId && !row.session_id) {
    await env.DB.prepare("UPDATE shipsite_orders SET session_id = ? WHERE id = ?").bind(String(data.checkoutSessionId), row.id).run().catch(() => null);
  }
  if (data.buyerEmail && !row.buyer_email) {
    await env.DB.prepare("UPDATE shipsite_orders SET buyer_email = ? WHERE id = ?").bind(String(data.buyerEmail), row.id).run().catch(() => null);
    row = { ...row, buyer_email: String(data.buyerEmail) };
  }
  const orderDigest = await sha256Hex(`${data.orderId ?? row.session_id ?? row.id}`);
  if (type === "checkout.completed" || type === "order.completed" || type === "subscription.activated") {
    if (row.status === "granted") return json(200, { ok: true, duplicate: true });
    const project = data.metadata?.shipsite_project_id;
    if (project && env.SHIPSITE_PROJECT_ID && String(project) !== String(env.SHIPSITE_PROJECT_ID)) {
      await env.DB.prepare("UPDATE shipsite_orders SET status = 'mismatch' WHERE id = ?").bind(row.id).run().catch(() => null);
      return json(200, { ok: true, rejected: "project_mismatch" });
    }
    const amount = data.amount != null ? String(data.amount) : null;
    const allowed = AMOUNTS_OK[row.tier] ?? [row.amount_usd];
    if (amount && !allowed.some((a) => Math.abs(Number(a) - Number(amount)) < 0.01)) {
      await env.DB.prepare("UPDATE shipsite_orders SET status = 'mismatch' WHERE id = ?").bind(row.id).run().catch(() => null);
      return json(200, { ok: true, rejected: "amount_mismatch" });
    }
    const granted = await grant(env, row, { providerOrderId: data.orderId ? String(data.orderId) : null });
    await env.DB.prepare("UPDATE shipsite_orders SET status = ? WHERE id = ?").bind(granted ? "granted" : "paid", row.id).run().catch(() => null);
    record(env, ctx, "purchase", "/pricing/", { tier: row.tier, amount_usd: Number(amount ?? row.amount_usd), provider: "waffo", order_id: orderDigest });
    return json(200, { ok: true, granted });
  }
  if (type === "refund.succeeded" || type === "refund.failed") {
    const refundId = String(data.refundId ?? event.eventId ?? "");
    const seen = await env.DB.prepare("SELECT id FROM shipsite_events WHERE name = 'refund' AND props LIKE ?").bind(`%${refundId}%`).first().catch(() => null);
    if (type === "refund.succeeded" && refundId && !seen) {
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ? AND store = ? AND mode = ?").bind(Date.now(), row.id, row.store, row.mode).run().catch(() => null);
      await env.DB.prepare("UPDATE shipsite_orders SET status = 'refunded' WHERE id = ?").bind(row.id).run().catch(() => null);
      record(env, ctx, "refund", "/pricing/", { tier: row.tier, amount_usd: Number(data.amount ?? row.amount_usd), provider: "waffo", order_id: orderDigest, refund_id: refundId });
    }
    return json(200, { ok: true });
  }
  if (type === "subscription.canceled" || type === "subscription.renewed") {
    if (type === "subscription.canceled") {
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE order_id = ? AND store = ? AND mode = ?").bind(Date.now(), row.id, row.store, row.mode).run().catch(() => null);
    }
    return json(200, { ok: true });
  }
  return json(200, { ok: true, ignored: true });
}

async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(String(s)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
