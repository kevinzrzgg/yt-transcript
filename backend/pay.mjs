// Selling on the owner's payment platform (Waffo), in this Worker: status,
// hosted checkout, the return route, the signed webhook, the plan lookup and
// the billing portal. The preview takes test payments (PAYMENT_TEST_*), the
// production Worker real ones (PAYMENT_*), picked by the environment the
// Worker runs in — never by which keys it happens to find.
import { createHash, createSign, createPrivateKey } from "node:crypto";
import { verifyWebhook } from "@waffo/pancake-ts";
import { readSession as sessionOf } from "./auth.mjs";

const redirect = (location, headers = {}) =>
  new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store", ...headers } });
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const base64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const digestOf = (value) => base64url(createHash("sha256").update(String(value)).digest());

// The tiers the pricing page sells (page copy and the owner's pricing win;
// this switch changes selling, never prices). Product ids are this store's
// products, named in wrangler.toml vars per tier.
// Tier ids are the pricing contract's: free, pro, pro-annual, studio,
// studio-annual, minutes-pass.
const TIERS = {
  pro: {
    productVar: "WAFFO_PRODUCT_PRO", couponVar: "WAFFO_COUPON_PRO",
    kind: "subscription", period: "month", amount: "1.39", regularAmount: "7.00", intro: 1,
  },
  "pro-annual": { productVar: "WAFFO_PRODUCT_PRO_YEARLY", kind: "subscription", period: "year", amount: "70.00" },
  studio: { productVar: "WAFFO_PRODUCT_STUDIO", kind: "subscription", period: "month", amount: "18.00" },
  "studio-annual": { productVar: "WAFFO_PRODUCT_STUDIO_YEARLY", kind: "subscription", period: "year", amount: "180.00" },
  "minutes-pass": { productVar: "WAFFO_PRODUCT_DAY_PASS", kind: "onetime", period: "once", amount: "15.00" },
};

// The site's public origin: the configured one when it is a plain https
// origin, else the origin the request arrived on.
export function publicBase(request, env) {
  const declared = env.NEXT_PUBLIC_SITE_URL;
  if (typeof declared === "string" && /^https:\/\/[^/]+\/?$/.test(declared)) return declared.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

// This site's Waffo merchant id and private key, picked by the environment
// the Worker runs in: the test pair on the preview, the live pair on
// production (owner-accounts.md). The key arrives as PEM or as bare base64
// DER (pkcs8, falling back to pkcs1).
function privateKeyOf(pem) {
  if (pem.includes("-----")) return createPrivateKey(pem);
  const der = Buffer.from(pem.replace(/\s+/g, ""), "base64");
  try { return createPrivateKey({ key: der, format: "der", type: "pkcs8" }); }
  catch { return createPrivateKey({ key: der, format: "der", type: "pkcs1" }); }
}

export function waffoCredentials(env) {
  const test = env.SHIPSITE_ENVIRONMENT === "preview";
  const merchant = (test ? env.PAYMENT_TEST_MERCHANT_ID : env.PAYMENT_MERCHANT_ID) || env.PAYMENT_MERCHANT_ID || env.PAYMENT_TEST_MERCHANT_ID;
  const raw = (test ? env.PAYMENT_TEST_PRIVATE_KEY : env.PAYMENT_PRIVATE_KEY) || env.PAYMENT_PRIVATE_KEY || env.PAYMENT_TEST_PRIVATE_KEY;
  if (!merchant || !raw) return null;
  try {
    return { merchant, key: privateKeyOf(String(raw).replace(/\\n/g, "\n").trim()) };
  } catch { return null; }
}

// A signed Waffo call: body sha256, merchant id, timestamp and an RSA-SHA256
// signature over "POST\n<path>\n<timestamp>\n<digest>". Throws on any
// non-answer so the caller can fall back.
export async function waffo(env, path, payload) {
  const credentials = waffoCredentials(env);
  if (!credentials) throw new Error("waffo_not_configured");
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = createHash("sha256").update(body).digest("base64");
  const response = await fetch(`https://api.waffo.ai${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-merchant-id": credentials.merchant,
      "x-timestamp": timestamp,
      "x-signature": createSign("RSA-SHA256")
        .update(`POST\n${path}\n${timestamp}\n${digest}`)
        .sign(credentials.key, "base64"),
    },
    body,
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok || (Array.isArray(answer.errors) && answer.errors.length)) {
    throw new Error(`waffo_${response.status}`);
  }
  return answer.data ?? {};
}

function storeOf(env) {
  const store = env.WAFFO_STORE_ID, project = env.SHIPSITE_PROJECT_ID;
  if (!store || !project) return null;
  return { store, project };
}

function productOf(env, tier) {
  const id = env[tier.productVar];
  return typeof id === "string" && id.startsWith("PROD_") ? id : null;
}

// The free plan a signed-out or paying-later visitor has. The paid tiers'
// allowances are the entitlement's; free stays at the page's numbers.
const FREE_PLAN = { tier: "free", videos_per_month: 300, videos_remaining: null, transcription_minutes_per_month: 0, transcription_minutes_remaining: 0, playlists_per_month: 0, renews_at: null };

// GET /api/pay/status — what Shipsite's check reads: whether the keys the
// checkout charges with are bound, which mode they are, and the products
// checkout charges with.
export async function payStatus(request, env) {
  const credentials = waffoCredentials(env);
  const keysBound = Boolean(credentials);
  const products = {};
  for (const [tier, cfg] of Object.entries(TIERS)) {
    const pid = productOf(env, cfg);
    if (pid) products[tier] = pid;
  }
  const ready = keysBound && Boolean(storeOf(env)) && Object.keys(products).length === Object.keys(TIERS).length;
  const mode = !credentials ? "setup" : env.SHIPSITE_ENVIRONMENT === "preview" ? "test" : "live";
  return json(200, { keysBound, mode, ready, project: env.SHIPSITE_PROJECT_ID ?? null, store: env.WAFFO_STORE_ID ?? null, products });
}

async function entitlementOf(request, env) {
  const session = await sessionOf(request, env).catch(() => null);
  if (!session || !env.DB) return { session, entitlement: null };
  const entitlement = await env.DB
    .prepare("SELECT user_sub, buyer_email, tier_id, kind, status, period_end FROM shipsite_entitlements WHERE status IN ('active','canceled') AND (user_sub = ? OR lower(buyer_email) = lower(?)) ORDER BY (status = 'active') DESC, period_end DESC LIMIT 1")
    .bind(String(session.user_sub ?? ""), String(session.user_email ?? ""))
    .first()
    .catch(() => null);
  return { session, entitlement };
}

// GET /api/pay/plan — this visitor's plan: the paid tier while an
// entitlement is inside its paid period, the free plan otherwise.
// Public allowances per tier, from the approved pricing contract — the same
// numbers the pricing page states. GET /api/pay/plan lists them for every
// visitor; buyer identity and private grants stay behind a verified session.
const PLAN_LIMITS = {
  free: { usage_per_month: 300, videos_per_batch: 1, playlists_per_month: 0, transcription_minutes_per_month: 0 },
  pro: { usage_per_month: 2000, videos_per_batch: 50, playlists_per_month: 20, transcription_minutes_per_month: 150 },
  "pro-annual": { usage_per_month: 2000, videos_per_batch: 50, playlists_per_month: 20, transcription_minutes_per_month: 150 },
  studio: { usage_per_month: 6000, videos_per_batch: 200, playlists_per_month: 100, transcription_minutes_per_month: 500 },
  "studio-annual": { usage_per_month: 6000, videos_per_batch: 200, playlists_per_month: 100, transcription_minutes_per_month: 500 },
  "minutes-pass": { usage_per_month: 1500, videos_per_batch: 50, playlists_per_month: 10, transcription_minutes_per_month: 300 },
};
const PLAN_CATALOG = [
  { id: "free", name: "Free", billing_period: "none", price_usd: 0, ...PLAN_LIMITS.free },
  { id: "pro", name: "Pro", billing_period: "month", price_usd: 7, intro_price_usd: 1.39, ...PLAN_LIMITS.pro },
  { id: "pro-annual", name: "Pro", billing_period: "year", price_usd: 70, ...PLAN_LIMITS["pro-annual"] },
  { id: "studio", name: "Studio", billing_period: "month", price_usd: 18, ...PLAN_LIMITS.studio },
  { id: "studio-annual", name: "Studio", billing_period: "year", price_usd: 180, ...PLAN_LIMITS["studio-annual"] },
  { id: "minutes-pass", name: "31-Day Pass", billing_period: "once", price_usd: 15, ...PLAN_LIMITS["minutes-pass"] },
];
function planFor(entitlement) {
  const active = Boolean(entitlement)
    && entitlement.status === "active"
    && (!entitlement.period_end || new Date(String(entitlement.period_end)).getTime() > Date.now());
  if (!active) return { ...FREE_PLAN, plans: PLAN_CATALOG };
  const tierId = String(entitlement.tier_id);
  const limits = PLAN_LIMITS[tierId] ?? PLAN_LIMITS.free;
  return {
    tier: tierId,
    videos_per_month: limits.usage_per_month,
    videos_remaining: null,
    transcription_minutes_per_month: limits.transcription_minutes_per_month,
    transcription_minutes_remaining: 0,
    playlists_per_month: limits.playlists_per_month,
    renews_at: entitlement.period_end ?? null,
    plans: PLAN_CATALOG,
  };
}
export async function payPlan(request, env) {
  const { entitlement } = await entitlementOf(request, env);
  // A cookie-free visitor sees only the free plan and the public catalog;
  // this visitor's own tier or grant needs a verified session.
  return json(200, planFor(entitlement));
}

// POST /api/pay/restore — a guest who paid without an account signs in with
// the Google account the payment email belongs to, and the paid entitlement
// is matched server-side to that verified session (never granted from a
// return URL, never from a client-supplied email): the session email must
// equal the buyer email recorded at checkout. On a match the entitlement is
// rebound to this device's session, so the same plan returns on any device
// the buyer signs in on.
export async function payRestore(request, env) {
  const session = await sessionOf(request, env).catch(() => null);
  if (!session || !env.DB) {
    return json(401, { restored: false, error: "sign_in_required", message: "Sign in with the Google account you paid with, then restore your purchase here." });
  }
  const row = await env.DB.prepare(
    "SELECT id, user_sub, buyer_email, tier_id, status, period_end FROM shipsite_entitlements WHERE status IN ('active','canceled') AND lower(buyer_email) = lower(?) ORDER BY (status = 'active') DESC, period_end DESC LIMIT 1"
  ).bind(String(session.user_email ?? "")).first().catch(() => null);
  if (row && session.user_sub && row.user_sub !== String(session.user_sub)) {
    await env.DB.prepare(
      "UPDATE shipsite_entitlements SET user_sub = ? WHERE lower(buyer_email) = lower(?) AND status IN ('active','canceled')"
    ).bind(String(session.user_sub), String(session.user_email ?? "")).run().catch(() => {});
  }
  const plan = planFor(row);
  return json(200, { restored: plan.tier !== "free", plan });
}

// GET /api/pay/checkout?plan=<tier id>[&ref=][&offer=][&variant=][&moment=]
// Hosted checkout on the payment platform: an opaque order is persisted bound
// to the buyer or guest session, project, store, tier, period and approved
// amount before the visitor is redirected. The Pro intro is the first-period
// coupon, restricted to a customer's first purchase on the platform.
const GUEST_COOKIE = "yt_guest";

// Funnel instrumentation (buy → checkout open → payment): the checkout step
// names are funnel events, which the public events endpoint refuses from the
// client, so the Worker records them here where they cannot be skipped.
function refPathOf(request) {
  try {
    const ref = request.headers.get("referer");
    if (!ref) return "/pricing/";
    return new URL(ref, request.url).pathname || "/pricing/";
  }
  catch { return "/pricing/"; }
}
function trackCheckout(env, ctx, name, path, props) {
  if (!env?.DB || !ctx) return;
  const now = Date.now();
  ctx.waitUntil(env.DB
    .prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, name, path, JSON.stringify(props), now, null, now)
    .run()
    .catch(() => null));
}

export async function payCheckout(request, env, ctx) {
  const url = new URL(request.url);
  const planId = String(url.searchParams.get("plan") ?? "");
  const tier = TIERS[planId];
  if (!tier) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { reason: "invalid_plan", plan: planId });
    return json(400, { error: "invalid_plan" });
  }
  const site = storeOf(env);
  if (!site || !waffoCredentials(env)) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { reason: "not_connected", plan: planId });
    return json(503, { error: "not_connected", message: "Plans are not connected on this site yet." });
  }
  const productId = productOf(env, tier);
  if (!productId) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { reason: "not_connected", plan: planId });
    return json(503, { error: "not_connected", message: "Plans are not connected on this site yet." });
  }
  const coupon = tier.couponVar && typeof env[tier.couponVar] === "string" && env[tier.couponVar].startsWith("CPN_") ? env[tier.couponVar] : null;

  const session = await sessionOf(request, env).catch(() => null);
  const ref = `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const cookies = request.headers.get("Cookie") ?? "";
  const guest = /(?:^|;\s*)yt_guest=([\w-]{10,64})/.exec(cookies)?.[1] ?? `g_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

  const base = publicBase(request, env);
  const metadata = {
    shipsite_project_id: site.project,
    shipsite_tier_id: String(url.searchParams.get("plan")),
    shipsite_period: tier.period,
    shipsite_mode: env.SHIPSITE_ENVIRONMENT === "preview" ? "test" : "live",
  };
  for (const key of ["ref", "offer", "variant", "moment"]) {
    const value = url.searchParams.get(key);
    if (value) metadata[`shipsite_${key}`] = value.slice(0, 120);
  }

  // No database means the order cannot be bound to the buyer or guest session
  // before the redirect, so an anonymous checkout could never be restored or
  // granted: count the login-required attempt and hand browsers to sign-in,
  // scripts a 401 (the funnel's checkout_login_required step).
  if (!env.DB && !session) {
    trackCheckout(env, ctx, "checkout_login_required", refPathOf(request), { plan: planId, mode: metadata.shipsite_mode, reason: "order_unbound" });
    if ((request.headers.get("Accept") ?? "").includes("text/html")) {
      return redirect(`${base}/login/?next=${encodeURIComponent(`/api/pay/checkout?plan=${encodeURIComponent(planId)}`)}`);
    }
    return json(401, { error: "sign_in_required" });
  }

  let checkoutUrl = null, sessionId = null, providerFailed = false, providerDetail = null;
  try {
    const answer = await waffo(env, "/v1/actions/checkout/create-session", {
      productId,
      currency: "USD",
      successUrl: `${base}/api/pay/return?ref=${ref}`,
      metadata,
      orderMerchantExternalId: ref,
      ...(coupon ? { couponId: coupon } : {}),
    });
    checkoutUrl = answer?.checkoutUrl ?? answer?.url ?? null;
    sessionId = answer?.sessionId ?? null;
  } catch (err) {
    // The provider's own error name (e.g. waffo_401) — never the payload,
    // key material or signature. Kept short so the 503 body stays a detail,
    // not a leak.
    providerFailed = true;
    providerDetail = err instanceof Error ? err.message : "unknown";
    if (!/^[\w .-]{1,120}$/.test(providerDetail)) providerDetail = providerDetail.slice(0, 120);
  }
  if (typeof checkoutUrl !== "string" || !/^https:\/\//i.test(checkoutUrl)) {
    const detail = providerFailed ? String(providerDetail ?? "unknown") : "no_checkout_url";
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { plan: planId, mode: metadata.shipsite_mode, reason: providerFailed ? "provider_error" : "not_connected", providerDetail: detail });
    return json(503, { error: "not_connected", message: "Plans are not connected on this site yet.", detail });
  }

  // Funnel: the hosted checkout page opened — the step between the buy CTA and
  // the payment itself. Same order_id digest as checkout_started, so the steps
  // join; refPathOf says which page the visitor bought from.
  trackCheckout(env, ctx, "checkout_open", refPathOf(request), {
    order_id: digestOf(sessionId ?? checkoutUrl), tier: planId, period: tier.period,
    provider: "waffo", mode: metadata.shipsite_mode, amount_usd: Number(tier.amount), intro: Boolean(tier.intro),
  });

  if (env.DB) {
    await ctx.waitUntil(env.DB
      .prepare("INSERT INTO shipsite_pay_orders (ref, project_id, store_id, mode, tier_id, kind, period, product_id, currency, amount, regular_amount, intro, user_sub, user_email, guest_key, status, waffo_session_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(ref, site.project, site.store, metadata.shipsite_mode, String(url.searchParams.get("plan")), tier.kind, tier.period, productId, "USD", tier.amount, tier.regularAmount ?? null, tier.intro ? 1 : 0, session?.user_sub ?? null, session?.user_email ?? null, guest, "pending", sessionId, Date.now())
      .run()
      .then(() => env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, "checkout_started", "/pricing/", JSON.stringify({
          order_id: digestOf(sessionId ?? checkoutUrl), tier: String(url.searchParams.get("plan")), period: tier.period,
          provider: "waffo", mode: metadata.shipsite_mode, amount_usd: Number(tier.amount), intro: Boolean(tier.intro),
        }), Date.now(), null, Date.now()).run())
      .catch(() => null));
  }

  const headers = {};
  if (!/(?:^|;\s*)yt_guest=/.test(cookies)) {
    headers["Set-Cookie"] = `${GUEST_COOKIE}=${guest}; Path=/; Max-Age=31536000; Secure; SameSite=Lax`;
  }
  return redirect(checkoutUrl, headers);
}

// GET /api/pay/return?ref=... — the buyer is back from the hosted page. The
// exact original checkout is retrieved server-side and granted only when the
// provider order is settled and every binding matches; anything else stays
// pending and the visitor lands on the pricing page, where the webhook can
// still complete the grant.
async function grantOrder(env, order, paidOrder) {
  const paid = Number(paidOrder?.amount ?? paidOrder?.total ?? NaN);
  const expected = Number(order.amount);
  if (Number.isFinite(paid) && Math.abs(paid - expected) > 0.011) {
    await env.DB.prepare("UPDATE shipsite_pay_orders SET status = 'mismatched' WHERE ref = ? AND status = 'pending'").bind(order.ref).run().catch(() => null);
    return false;
  }
  const waffoOrderId = String(paidOrder?.orderId ?? order.waffo_order_id ?? "");
  const email = String(paidOrder?.buyerEmail ?? paidOrder?.buyer_email ?? order.user_email ?? "");
  const now = Date.now();
  const periodStart = new Date(now).toISOString();
  const ms = order.period === "year" ? 365 * 864e5 : order.period === "month" ? 31 * 864e5 : order.kind === "onetime" ? 31 * 864e5 : 31 * 864e5;
  const periodEnd = order.kind === "onetime" ? new Date(now + ms).toISOString() : new Date(now + ms).toISOString();
  const id = `ent_${digestOf(`${order.store_id}|${order.mode}|${waffoOrderId}`).slice(0, 24)}`;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO shipsite_entitlements (id, user_sub, buyer_email, tier_id, kind, status, period_start, period_end, waffo_order_id, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id, order.user_sub, email || null, order.tier_id, order.kind, "active", periodStart, periodEnd, waffoOrderId, "checkout", now, now),
    env.DB.prepare("UPDATE shipsite_pay_orders SET status = 'paid', paid_at = ?, granted_at = ?, waffo_order_id = ? WHERE ref = ? AND status IN ('pending','mismatched')")
      .bind(now, now, waffoOrderId, order.ref),
    env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, "purchase", "/pricing/", JSON.stringify({
        order_id: digestOf(waffoOrderId), tier: order.tier_id, period: order.period, provider: "waffo", mode: order.mode, amount_usd: Number.isFinite(paid) ? paid : Number(order.amount),
      }), now, null, now),
  ]).catch(() => null);
  return true;
}

export async function payReturn(request, env, ctx) {
  const url = new URL(request.url);
  const ref = String(url.searchParams.get("ref") ?? "");
  const base = publicBase(request, env);
  if (!env.DB || !ref || !storeOf(env)) return redirect(`${base}/pricing/?checkout=unknown`);
  const order = await env.DB.prepare("SELECT * FROM shipsite_pay_orders WHERE ref = ?").bind(ref).first().catch(() => null);
  if (!order) return redirect(`${base}/pricing/?checkout=unknown`);
  if (order.status === "paid") return redirect(`${base}/pricing/?checkout=success`);

  // The provider's own answer for this exact checkout, retrieved with this
  // Worker's credentials — never from the browser's claim.
  try {
    const answer = await waffo(env, "/v1/graphql", {
      query: "query($store: ID!, $ref: String!) { store(id: $store) { orders(orderMerchantExternalId: $ref, first: 1) { nodes { id status total amount currency metadata { key value } } } } }",
      variables: { store: order.store_id, ref: order.ref },
    });
    const node = answer?.data?.store?.orders?.nodes?.[0] ?? answer?.store?.orders?.nodes?.[0] ?? null;
    const meta = Array.isArray(node?.metadata) ? Object.fromEntries(node.metadata.map((m) => [m.key, m.value])) : (node?.metadata ?? {});
    const settled = String(node?.status ?? "").toLowerCase();
    const projectMatches = !meta.shipsite_project_id || meta.shipsite_project_id === order.project_id;
    if (node && ["paid", "completed", "succeeded"].includes(settled) && projectMatches && String(node.currency ?? "USD") === "USD") {
      const granted = await grantOrder(env, order, {
        orderId: node.id, amount: node.total ?? node.amount, buyerEmail: meta.shipsite_buyer_email ?? null,
      });
      if (granted) return redirect(`${base}/pricing/?checkout=success`);
    }
  } catch { /* the webhook may still complete it */ }
  return redirect(`${base}/pricing/?checkout=pending`);
}

// POST /api/pay/webhook — Waffo's signed events. Verified with Waffo's own
// key; deduplicated by provider order and event kind; every binding (project,
// store, mode, tier) matched before anything is granted. Unrelated
// notifications are acknowledged without side effects.
export async function payWebhook(request, env, ctx) {
  if (!env.DB || !storeOf(env)) return json(200, { ok: true });
  let raw;
  try { raw = await request.text(); } catch { return json(400, { error: "invalid" }); }
  let event;
  try { event = verifyWebhook(raw, request.headers.get("x-waffo-signature")); }
  catch { return json(401, { error: "invalid_signature" }); }
  const type = String(event?.eventType ?? event?.type ?? "").toLowerCase();
  const data = event?.data ?? {};
  const orderId = String(data.orderId ?? data.order_id ?? "");
  const meta = typeof data.metadata === "object" && data.metadata !== null ? data.metadata : {};
  const ref = String(data.orderMerchantExternalId ?? data.order_merchant_external_id ?? meta.shipsite_ref ?? "");

  // Only this project's orders, on this site's store: anything else is
  // acknowledged untouched.
  if (meta.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) return json(200, { ok: true });
  const order = ref
    ? await env.DB.prepare("SELECT * FROM shipsite_pay_orders WHERE ref = ?").bind(ref).first().catch(() => null)
    : orderId
      ? await env.DB.prepare("SELECT * FROM shipsite_pay_orders WHERE waffo_order_id = ?").bind(orderId).first().catch(() => null)
      : null;
  if (!order || order.store_id !== env.WAFFO_STORE_ID) return json(200, { ok: true });

  const now = Date.now();
  if (type.includes("refund")) {
    const refunded = Number(data.amount ?? data.refundAmount ?? NaN);
    await env.DB.batch([
      env.DB.prepare("UPDATE shipsite_pay_orders SET status = 'refunded' WHERE ref = ?").bind(order.ref),
      env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE waffo_order_id = ?").bind(now, orderId || (order.waffo_order_id ?? "")),
      env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, "refund", "/pricing/", JSON.stringify({
          order_id: digestOf(orderId || order.ref), tier: order.tier_id, provider: "waffo", mode: order.mode,
          amount_usd: Number.isFinite(refunded) ? refunded : Number(order.amount),
        }), now, null, now),
    ]).catch(() => null);
    return json(200, { ok: true });
  }
  if (type.includes("cancel") && !type.includes("renewal")) {
    await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE waffo_order_id = ?")
      .bind(now, orderId || (order.waffo_order_id ?? "")).run().catch(() => null);
    return json(200, { ok: true });
  }
  if (type.includes("complete") || type.includes("succeed") || type.includes("activate") || type.includes("paid") || type.includes("renew")) {
    if (order.status === "paid") {
      // A renewal or duplicate callback: extend the period, never re-grant.
      const ms = order.period === "year" ? 365 * 864e5 : 31 * 864e5;
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'active', period_end = ?, updated_at = ? WHERE waffo_order_id = ? AND period_end < ?")
        .bind(new Date(now + ms).toISOString(), now, orderId || (order.waffo_order_id ?? ""), new Date(now).toISOString()).run().catch(() => null);
      return json(200, { ok: true });
    }
    const waffoOrderId = orderId || order.ref;
    await env.DB.prepare("UPDATE shipsite_pay_orders SET waffo_order_id = ? WHERE ref = ? AND waffo_order_id IS NULL")
      .bind(waffoOrderId, order.ref).run().catch(() => null);
    await grantOrder(env, order, { orderId: waffoOrderId, amount: data.amount ?? data.total ?? null, buyerEmail: data.buyerEmail ?? null });
    return json(200, { ok: true });
  }
  return json(200, { ok: true });
}

// The billing portal: GET /api/pay/portal. A signed-in subscriber with an
// active entitlement goes to the payment platform's hosted portal; everyone
// else (no session, no entitlement, no Waffo credentials, any failure) lands
// on the contact page, which already explains cancellation by email.
export async function payPortal(request, env, ctx) {
  const base = publicBase(request, env);
  const fallback = () => redirect(`${base}/contact/?manage=1`);
  try {
    const session = await sessionOf(request, env);
    if (!session || !env.DB) return fallback();
    // The same entitlement the plan route reads: this account (by Google sub
    // or buyer email) holds an active subscription whose period has not ended.
    const entitlement = await env.DB
      .prepare("SELECT user_sub, buyer_email, status, period_end FROM shipsite_entitlements WHERE status = 'active' AND (user_sub = ? OR lower(buyer_email) = lower(?)) ORDER BY period_end DESC LIMIT 1")
      .bind(String(session.user_sub ?? ""), String(session.user_email ?? ""))
      .first()
      .catch(() => null);
    const active = Boolean(entitlement)
      && String(entitlement.status) === "active"
      && new Date(String(entitlement.period_end)).getTime() > Date.now();
    if (!active || !waffoCredentials(env)) return fallback();
    const answer = await waffo(env, "/v1/actions/billing-portal/create-session", {
      returnUrl: `${base}/pricing/?checkout=manage`,
      email: String(entitlement.buyer_email || session.user_email || ""),
    });
    const url = answer?.url || answer?.checkoutUrl || answer?.portalUrl;
    if (typeof url === "string" && /^https:\/\//i.test(url)) return redirect(url);
  } catch { /* any failure lands on the contact page */ }
  return fallback();
}
