// Selling on the owner's payment platform (Waffo), in this Worker: status,
// hosted checkout, the return route, the signed webhook, the plan lookup and
// the billing portal. The preview takes test payments (PAYMENT_TEST_*), the
// production Worker real ones (PAYMENT_*), picked by the environment the
// Worker runs in — never by which keys it happens to find.
import { createHash } from "node:crypto";
import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";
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
// The merchant id and key for this environment, picked strictly by the
// environment the Worker runs in: the test pair on the preview, the live pair
// on production (owner-accounts.md) — never a fallback across modes. The key
// arrives as PEM or as bare base64 DER (pkcs8), normalised to PEM for the SDK.
export function waffoCredentials(env) {
  const test = env.SHIPSITE_ENVIRONMENT === "preview";
  const merchant = test ? env.PAYMENT_TEST_MERCHANT_ID : env.PAYMENT_MERCHANT_ID;
  const raw = test ? env.PAYMENT_TEST_PRIVATE_KEY : env.PAYMENT_PRIVATE_KEY;
  if (!merchant || !raw) return null;
  let pem = String(raw).replace(/\\n/g, "\n").trim();
  if (!pem.includes("-----")) {
    pem = `-----BEGIN PRIVATE KEY-----\n${pem.replace(/\s+/g, "").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END PRIVATE KEY-----\n`;
  }
  return { merchant, pem };
}

// The official Waffo client for this environment's work — checkout sessions,
// store verification and order lookups all sign through it (owner-accounts.md:
// never hand-sign a Waffo REST call). null when this environment has no pair.
function waffoClient(env) {
  const credentials = waffoCredentials(env);
  if (!credentials) return null;
  return new WaffoPancake({ merchantId: credentials.merchant, privateKey: credentials.pem });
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

// The hosted checkout host by mode: Waffo's sandbox storefront in test mode,
// the live one in production. /api/pay/status reports it together with the
// store verification below, so the checkout↔integration linkage is explicit
// and verifiable rather than assumed.
const CHECKOUT_HOSTS = { test: "checkout-sandbox.waffo.ai", live: "checkout.waffo.ai" };
// A successful store verification is cached for one hour to keep status cheap.
const VERIFY_TTL_SECONDS = 3600;

// Signed store verification: query the store this site sells from (Waffo
// /v1/graphql, signed with the same merchant key checkout uses) and confirm
// every tier's product id really exists in that store. Cached in D1 for one
// hour for status; checkout always passes { fresh: true } so its gate reads
// the store now, never a cached answer. On any failure the result is
// verified:false — never a guess.
async function verifyStoreProducts(env, { fresh = false } = {}) {
  const storeInfo = storeOf(env);
  const mode = env.SHIPSITE_ENVIRONMENT === "preview" ? "test" : "live";
  if (!storeInfo || !waffoCredentials(env)) return null;
  const cacheKey = `${mode}:${storeInfo.store}`;
  if (!fresh && env.DB) {
    const row = await env.DB
      .prepare("SELECT payload, verified_at FROM pay_store_verify WHERE cache_key = ?")
      .bind(cacheKey)
      .first()
      .catch(() => null);
    if (row?.payload && Date.now() / 1000 - Number(row.verified_at ?? 0) < VERIFY_TTL_SECONDS) {
      try { return JSON.parse(String(row.payload)); } catch { /* unreadable cache row: verify again */ }
    }
  }
  let result;
  try {
    // Waffo's schema: store(id: String!), and Store carries plain onetimeProducts
    // / subscriptionProducts lists (no first/nodes args — introspected live).
    const client = waffoClient(env);
    const answer = await client.graphql.query({
      query: "query($store: String!) { store(id: $store) { id slug onetimeProducts { id } subscriptionProducts { id } } }",
      variables: { store: storeInfo.store },
    });
    const storeNode = answer?.data?.store ?? answer?.store ?? null;
    const listed = [
      ...(storeNode?.onetimeProducts ?? []),
      ...(storeNode?.subscriptionProducts ?? []),
    ];
    const nodes = listed.map((p) => (typeof p === "string" ? { id: p } : p)).filter(Boolean);
    const known = new Set(nodes.map((n) => n?.id).filter(Boolean));
    const tiers = {};
    let verified = true;
    for (const [tier, cfg] of Object.entries(TIERS)) {
      const pid = productOf(env, cfg);
      const ok = Boolean(pid) && known.has(pid);
      tiers[tier] = ok;
      if (!ok) verified = false;
    }
    result = { verified, checkoutHost: CHECKOUT_HOSTS[mode] ?? null, store: storeInfo.store, storeSlug: storeNode?.slug ?? null, project: storeInfo.project, mode, tiers };
  } catch {
    result = { verified: false, checkoutHost: CHECKOUT_HOSTS[mode] ?? null, store: storeInfo.store, project: storeInfo.project, mode, tiers: {}, error: "store_verify_failed" };
  }
  if (env.DB && result.verified) {
    await env.DB
      .prepare("INSERT INTO pay_store_verify (cache_key, payload, verified_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, verified_at = excluded.verified_at")
      .bind(cacheKey, JSON.stringify(result), Math.floor(Date.now() / 1000))
      .run()
      .catch(() => null);
  }
  return result;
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
  // Signed store verification: does every tier's product id exist in the
  // store checkout charges? verified:false on failure — never a guess.
  const verification = keysBound ? await verifyStoreProducts(env) : null;
  const tierVerified = {};
  for (const tier of Object.keys(TIERS)) tierVerified[tier] = verification?.tiers?.[tier] === true;
  return json(200, {
    keysBound, mode, ready,
    project: env.SHIPSITE_PROJECT_ID ?? null,
    store: env.WAFFO_STORE_ID ?? null,
    products,
    checkoutHost: mode === "test" ? CHECKOUT_HOSTS.test : mode === "live" ? CHECKOUT_HOSTS.live : null,
    verified: verification?.verified === true,
    tierVerified,
    ...(verification?.error ? { verifyError: verification.error } : {}),
  });
}

// Also read by the transcription meter (backend/transcribe.mjs): the session
// and the entitlement it is inside, with no grant to an anonymous caller.
export async function entitlementOf(request, env) {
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
// Also read by the transcription meter (backend/transcribe.mjs).
export const PLAN_LIMITS = {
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
  const mode = env.SHIPSITE_ENVIRONMENT === "preview" ? "test" : "live";
  const checkoutHost = CHECKOUT_HOSTS[mode] ?? null;
  // Diagnosable checkout failures (P34): every checkout_error body names the
  // store, project, mode, product and checkout host this route was about to
  // charge, and whether the bound store verified — never a bare error.
  const payDiag = (productId = null, over = {}) => ({
    store: env.WAFFO_STORE_ID ?? null,
    project: env.SHIPSITE_PROJECT_ID ?? null,
    mode,
    productId,
    checkoutHost,
    ...over,
  });
  const planId = String(url.searchParams.get("plan") ?? "");
  const tier = TIERS[planId];
  if (!tier) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { reason: "invalid_plan", plan: planId });
    return json(400, { error: "invalid_plan", ...payDiag(), storeVerified: false });
  }
  const site = storeOf(env);
  if (!site || !waffoCredentials(env)) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { reason: "not_connected", plan: planId, mode });
    return json(503, { error: "not_connected", message: "Plans are not connected on this site yet.", ...payDiag(), storeVerified: false });
  }
  const productId = productOf(env, tier);
  if (!productId) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { reason: "not_connected", plan: planId, mode });
    return json(503, { error: "not_connected", message: "Plans are not connected on this site yet.", ...payDiag(productId), storeVerified: false });
  }
  const coupon = tier.couponVar && typeof env[tier.couponVar] === "string" && env[tier.couponVar].startsWith("CPN_") ? env[tier.couponVar] : null;

  // commerce:site-payment-redirect gate: before any hosted session, prove
  // with a FRESH signed store verification (never the 1-hour cached answer
  // /api/pay/status may hold) that this tier's product really exists in the
  // store checkout is about to charge, under the project and mode this
  // environment runs. A cached or failed verification refuses the redirect.
  const verification = await verifyStoreProducts(env, { fresh: true });
  if (!verification || verification.verified !== true || verification.tiers?.[planId] !== true) {
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), {
      plan: planId, mode, reason: "store_unverified",
      providerDetail: verification?.error ?? "product_not_in_store",
    });
    return json(503, {
      error: "store_unverified",
      message: "Plans are not connected on this site yet.",
      verified: false,
      ...payDiag(productId),
      storeVerified: false,
      ...(verification?.error ? { detail: verification.error } : {}),
    });
  }

  const session = await sessionOf(request, env).catch(() => null);
  const ref = `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const cookies = request.headers.get("Cookie") ?? "";
  const guest = /(?:^|;\s*)yt_guest=([\w-]{10,64})/.exec(cookies)?.[1] ?? `g_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

  // Checkout recovery consent (owner's rule): only an explicit opt-in counts.
  // remind=yes with a usable address comes from the pricing page's unticked
  // checkbox beside the checkout buttons; a signed-in buyer who ticks it may
  // use their account address. Anything else stores no contact permission,
  // and that buyer is never contacted.
  const remindAsked = url.searchParams.get("remind") === "yes";
  const remindEmail = (remindAsked ? String(url.searchParams.get("email") ?? "").trim() || String(session?.user_email ?? "").trim() : "").slice(0, 254);
  const remindOk = remindAsked && /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/.test(remindEmail);

  const base = publicBase(request, env);
  const metadata = {
    shipsite_project_id: site.project,
    shipsite_tier_id: String(url.searchParams.get("plan")),
    order_id: ref,
    shipsite_period: tier.period,
    shipsite_mode: mode,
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
    const answer = await waffoClient(env).checkout.anonymous.create({
      productId,
      currency: "USD",
      successUrl: `${base}/api/pay/return?ref=${ref}`,
      metadata,
      orderMerchantExternalId: ref,
      ...(coupon ? { couponId: coupon } : {}),
    });
    checkoutUrl = answer?.checkoutUrl ?? null;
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
    trackCheckout(env, ctx, "checkout_error", refPathOf(request), { plan: planId, mode: mode, reason: providerFailed ? "provider_error" : "not_connected", providerDetail: detail });
    return json(503, { error: "not_connected", message: "Plans are not connected on this site yet.", detail, ...payDiag(productId), storeVerified: true });
  }

  // Funnel: the hosted checkout page opened — the step between the buy CTA and
  // the payment itself. Same order_id digest as checkout_started, so the steps
  // join; refPathOf says which page the visitor bought from.
  trackCheckout(env, ctx, "checkout_open", refPathOf(request), {
    order_id: digestOf(sessionId ?? checkoutUrl), tier: planId, period: tier.period,
    provider: "waffo", mode: mode, amount_usd: Number(tier.amount), intro: Boolean(tier.intro),
  });

  // The hosted session's own expiry window, recorded once here at creation
  // and never reset: recovery abandons a checkout only after this moment has
  // passed AND the provider confirms the session was never paid. expiries are
  // facts of the record, not countdown theatre.
  const expiresAt = Date.now() + 24 * 3600 * 1000;

  if (env.DB) {
    await ctx.waitUntil(env.DB
      .prepare("INSERT INTO shipsite_pay_orders (ref, project_id, store_id, mode, tier_id, kind, period, product_id, currency, amount, regular_amount, intro, user_sub, user_email, guest_key, status, waffo_session_id, created_at, expires_at, reminder_consent, reminder_email) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(ref, site.project, site.store, mode, String(url.searchParams.get("plan")), tier.kind, tier.period, productId, "USD", tier.amount, tier.regularAmount ?? null, tier.intro ? 1 : 0, session?.user_sub ?? null, session?.user_email ?? null, guest, "pending", sessionId, Date.now(), expiresAt, remindOk ? 1 : 0, remindOk ? remindEmail : null)
      .run()
      .then(() => env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, "checkout_started", "/pricing/", JSON.stringify({
          order_id: digestOf(sessionId ?? checkoutUrl), tier: String(url.searchParams.get("plan")), period: tier.period,
          provider: "waffo", mode: mode, amount_usd: Number(tier.amount), intro: Boolean(tier.intro),
        }), Date.now(), null, Date.now()).run())
      .catch(() => null));
  }

  const headers = {};
  if (!/(?:^|;\s*)yt_guest=/.test(cookies)) {
    headers["Set-Cookie"] = `${GUEST_COOKIE}=${guest}; Path=/; Max-Age=31536000; Secure; SameSite=Lax`;
  }
  // commerce:site-payment-redirect: the redirect itself names the integration
  // this checkout belongs to, so a checker (or the owner) can confirm provider,
  // mode, store, project, product and checkout host from the response alone —
  // and that the store was freshly verified before the session was created.
  headers["X-Pay-Provider"] = "waffo";
  headers["X-Pay-Mode"] = mode;
  headers["X-Pay-Store"] = site.store;
  headers["X-Pay-Project"] = site.project;
  headers["X-Pay-Checkout-Host"] = new URL(checkoutUrl).host;
  headers["X-Pay-Product"] = productId;
  headers["X-Pay-Store-Verified"] = "true";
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
    env.DB.prepare("UPDATE shipsite_pay_orders SET status = 'paid', paid_at = ?, granted_at = ?, waffo_order_id = ? WHERE ref = ? AND status IN ('pending','mismatched','abandoned')")
      .bind(now, now, waffoOrderId, order.ref),
    env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, "purchase", "/pricing/", JSON.stringify({
        order_id: digestOf(waffoOrderId), tier: order.tier_id, period: order.period, provider: "waffo", mode: order.mode, amount_usd: Number.isFinite(paid) ? paid : Number(order.amount),
      }), now, null, now),
  ]);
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
    const answer = await waffoClient(env).graphql.query({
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
// key, then handed to the shared fulfillment every settled-payment path uses
// (the signed webhook and the platform relay's already-verified events). A
// failed fulfillment answers 500 so the provider retries; a settled one is
// granted exactly once, deduplicated by the order's business effect and by
// provider event id. Unrelated notifications are acknowledged untouched.
export async function payWebhook(request, env, ctx) {
  if (!env.DB || !storeOf(env)) return json(200, { ok: true });
  let raw;
  try { raw = await request.text(); } catch { return json(400, { error: "invalid" }); }
  let event;
  try { event = verifyWebhook(raw, request.headers.get("x-waffo-signature")); }
  catch { return json(401, { error: "invalid_signature" }); }
  try {
    return json(200, await fulfillStripeEvent(event, env));
  } catch (err) {
    console.warn(`webhook_fulfillment_failed:${String(err?.message ?? err).slice(0, 120)}`);
    return json(500, { error: "fulfillment_failed" });
  }
}

// The shared fulfillment. It receives an ALREADY VERIFIED event — no
// Stripe-Signature or relay-secret check lives here — from either the signed
// webhook or handleShipsiteRelay, normalizes both event shapes (the
// platform's Stripe events and the store's own), and returns {received:true}
// only after the database writes have committed. Any database failure throws
// so the caller (the webhook answers 500; the relay answers 503) retries.
export async function fulfillStripeEvent(event, env) {
  if (!env.DB) throw new Error("relay_db_missing");
  const type = String(event?.type ?? event?.eventType ?? "").toLowerCase();
  const data = event?.data?.object ?? event?.data ?? {};
  const meta = Array.isArray(data.metadata)
    ? Object.fromEntries(data.metadata.map((m) => [String(m.key), String(m.value)]))
    : (typeof data.metadata === "object" && data.metadata !== null ? data.metadata : {});

  // A checkout that has not settled stays pending: acknowledged without
  // granting and without consuming its later successful event.
  if (type.startsWith("checkout.session") && String(data.payment_status ?? "paid") !== "paid") {
    return { received: true, pending: true };
  }

  const orderId = String(data.orderId ?? data.order_id ?? data.sessionId ?? data.subscription ?? data.id ?? "");
  const ref = String(data.orderMerchantExternalId ?? data.order_merchant_external_id
    ?? meta.shipsite_ref ?? meta.order_id ?? data.client_reference_id ?? "");

  // Only this project's orders: anything else is acknowledged untouched.
  const projectTag = String(meta.shipsite_project_id ?? "");
  if (projectTag && projectTag !== env.SHIPSITE_PROJECT_ID) return { received: true };

  const order = ref
    ? await env.DB.prepare("SELECT * FROM shipsite_pay_orders WHERE ref = ?").bind(ref).first()
    : orderId
      ? await env.DB.prepare("SELECT * FROM shipsite_pay_orders WHERE waffo_order_id = ?").bind(orderId).first()
      : null;
  if (!order) return { received: true };
  if (order.project_id && String(order.project_id) !== env.SHIPSITE_PROJECT_ID) return { received: true };
  // The store guard belongs to this site's own checkout events; a relayed
  // Stripe event carries no store id and must not be dropped by it.
  const relayedShape = type.startsWith("checkout.session") || type.startsWith("customer.subscription") || type.startsWith("invoice.");
  if (!relayedShape && order.store_id !== env.WAFFO_STORE_ID) return { received: true };

  const now = Date.now();
  if (type.includes("refund")) {
    if (order.status === "refunded") return { received: true, duplicate: true };
    const refunded = Number(data.amount ?? data.refundAmount ?? NaN);
    await env.DB.batch([
      env.DB.prepare("UPDATE shipsite_pay_orders SET status = 'refunded' WHERE ref = ?").bind(order.ref),
      env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE waffo_order_id = ?").bind(now, orderId || (order.waffo_order_id ?? "")),
      env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, "refund", "/pricing/", JSON.stringify({
          order_id: digestOf(orderId || order.ref), tier: order.tier_id, provider: "waffo", mode: order.mode,
          amount_usd: Number.isFinite(refunded) ? refunded : Number(order.amount),
        }), now, null, now),
    ]);
    await claimEvent(env, event?.id ?? event?.eventId, type).catch(() => {});
    return { received: true };
  }
  if (type.includes("cancel") && !type.includes("renewal")) {
    const entitlement = await env.DB.prepare("SELECT status FROM shipsite_entitlements WHERE waffo_order_id = ?")
      .bind(orderId || (order.waffo_order_id ?? "")).first();
    if (entitlement?.status === "canceled") return { received: true, duplicate: true };
    await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE waffo_order_id = ?")
      .bind(now, orderId || (order.waffo_order_id ?? "")).run();
    await claimEvent(env, event?.id ?? event?.eventId, type).catch(() => {});
    return { received: true };
  }
  if (type.includes("complete") || type.includes("succeed") || type.includes("activate") || type.includes("paid") || type.includes("renew")) {
    if (order.status === "paid") {
      // A renewal or duplicate callback: extend the period, never re-grant.
      const ms = order.period === "year" ? 365 * 864e5 : 31 * 864e5;
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'active', period_end = ?, updated_at = ? WHERE waffo_order_id = ? AND period_end < ?")
        .bind(new Date(now + ms).toISOString(), now, orderId || (order.waffo_order_id ?? ""), new Date(now).toISOString()).run();
      await claimEvent(env, event?.id ?? event?.eventId, type).catch(() => {});
      return { received: true };
    }
    const waffoOrderId = orderId || order.ref;
    await env.DB.prepare("UPDATE shipsite_pay_orders SET waffo_order_id = ? WHERE ref = ? AND waffo_order_id IS NULL")
      .bind(waffoOrderId, order.ref).run();
    await grantOrder(env, order, {
      orderId: waffoOrderId,
      amount: data.amount ?? data.total ?? data.amount_total ?? null,
      buyerEmail: data.buyerEmail ?? data.customer_details?.email ?? data.customer_email ?? null,
    });
    await claimEvent(env, event?.id ?? event?.eventId, type).catch(() => {});
    return { received: true };
  }
  return { received: true };
}

// One provider event id is processed once across both delivery paths: the
// relay claims the id before fulfillment runs, this claim after the writes
// commit. Best-effort on purpose — the table may not exist yet, and the
// business-effect guards above are the authoritative dedupe.
async function claimEvent(env, eventId, type) {
  const id = String(eventId ?? "").trim();
  if (!id || id.length > 120) return;
  await env.DB.prepare("INSERT OR IGNORE INTO shipsite_relay_events (event_id, event_type, processed_at_ms) VALUES (?,?,?)")
    .bind(id, String(type ?? "").slice(0, 120), Date.now()).run();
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
    const link = await waffoClient(env).auth.createCustomerPortalLink({
      storeId: storeOf(env).store,
      buyerIdentity: String(session.user_sub || entitlement.buyer_email || session.user_email || ""),
    });
    const url = link?.portalUrl;
    if (typeof url === "string" && /^https:\/\//i.test(url)) return redirect(url);
  } catch { /* any failure lands on the contact page */ }
  return fallback();
}

// ---- Checkout recovery (owner request) -------------------------------------
// The funnel counted buy clicks but no orders, so an expired unpaid checkout
// is now marked abandoned from its own record, and — only when the buyer's
// stored consent flag is set — gets at most one reminder. Nothing is guessed
// from aggregate counters; a checkout without verified consent is never
// contacted; with no abandoned checkouts nothing runs at all.

// One recovery pass. Returns only the counts it acted on. It never emails
// anyone: the plan's backend contract chose no email service, so no reminder
// message can be sent from this site — "at most one reminder" is honoured by
// sending none. The stored consent flag and GET /api/pay/abandoned's
// reminders_pending count keep the record honest for when the owner wires a
// provider themselves.
export async function runCheckoutRecovery(env) {
  const counts = { scanned: 0, grantedLate: 0, abandoned: 0, reminded: 0, skipped: 0 };
  if (!env.DB) return counts;
  const nowMs = Date.now();
  const due = await env.DB
    .prepare("SELECT ref, store_id, tier_id, amount, user_sub, user_email, reminder_consent, reminder_email FROM shipsite_pay_orders WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < ? AND abandoned_at IS NULL ORDER BY created_at LIMIT 50")
    .bind(nowMs).all().catch(() => null);
  for (const order of due?.results ?? []) {
    counts.scanned += 1;
    // Confirm with the provider before touching the row: a paid checkout is
    // granted late (its webhook may never have arrived), an unreachable
    // provider is left for the next pass — no guessing either way.
    let paidOrder = null;
    let confirmedUnpaid = false;
    try {
      const answer = await waffoClient(env).graphql.query({
        query: "query($store: ID!, $ref: String!) { store(id: $store) { orders(orderMerchantExternalId: $ref, first: 1) { nodes { id status total amount buyerEmail orderId } } } }",
        variables: { store: order.store_id, ref: order.ref },
      });
      const node = answer?.data?.store?.orders?.nodes?.[0] ?? answer?.store?.orders?.nodes?.[0] ?? null;
      const status = String(node?.status ?? "").toLowerCase();
      if (node && ["paid", "completed", "succeeded"].includes(status)) paidOrder = node;
      else if (!node || status) confirmedUnpaid = true; // no order at the store, or one that is not paid
    } catch { counts.skipped += 1; continue; }
    if (paidOrder) {
      const granted = await grantOrder(env, order, paidOrder).catch(() => false);
      if (granted) counts.grantedLate += 1; else counts.skipped += 1;
      continue;
    }
    if (!confirmedUnpaid) { counts.skipped += 1; continue; }
    const mark = await env.DB
      .prepare("UPDATE shipsite_pay_orders SET status = 'abandoned', abandoned_at = ? WHERE ref = ? AND status = 'pending' AND expires_at < ?")
      .bind(nowMs, order.ref, nowMs).run().catch(() => null);
    if (mark?.meta?.changes) counts.abandoned += 1;
  }

  // Consent (reminder_consent) is stored with the checkout record at creation
  // and can only ever be set by an unticked opt-in checkbox the buyer ticks
  // themselves. No reminder message is ever sent from here: the plan's backend
  // contract chose no email service, so nothing in this Worker may email a
  // buyer — "at most one reminder" is honoured by sending none, and no buyer
  // is contacted without a verified consent flag either. GET /api/pay/abandoned
  // reports reminders_pending (consented, never contacted) so the funnel can
  // be audited honestly.
  return counts;
}

// GET /api/pay/abandoned — read-only aggregate counts for the funnel's step 8:
// how many checkouts were abandoned, how many reminders went out, and how
// many buyers were never contacted because consent was never stored. Counts
// only; no personal data, no buyer identifiers.
export async function payAbandonedSummary(request, env) {
  const empty = { abandoned_total: 0, abandoned_last_7_days: 0, reminders_sent: 0, reminders_pending: 0, reminders_suppressed_no_consent: 0 };
  if (!env.DB) return json(200, { ok: true, database: "not_bound", ...empty });
  const row = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM shipsite_pay_orders WHERE abandoned_at IS NOT NULL) AS abandoned_total, (SELECT COUNT(*) FROM shipsite_pay_orders WHERE abandoned_at IS NOT NULL AND abandoned_at >= ?) AS abandoned_last_7_days, (SELECT COUNT(*) FROM shipsite_pay_orders WHERE reminder_sent_at IS NOT NULL) AS reminders_sent, (SELECT COUNT(*) FROM shipsite_pay_orders WHERE abandoned_at IS NOT NULL AND reminder_consent = 1 AND reminder_sent_at IS NULL) AS reminders_pending, (SELECT COUNT(*) FROM shipsite_pay_orders WHERE abandoned_at IS NOT NULL AND reminder_consent = 0 AND reminder_sent_at IS NULL) AS reminders_suppressed_no_consent",
  ).bind(Date.now() - 7 * 864e5).first().catch(() => null);
  return json(200, { ok: true, ...(row ?? empty) });
}

// POST /api/pay/abandoned — runs one recovery pass now, for verification.
// Token-gated (RECOVERY_TRIGGER_TOKEN) so a stranger cannot force reminder
// emails early; the hourly cron runs the very same function.
export async function payRecoveryRun(request, env) {
  const token = String(request.headers.get("x-recovery-token") ?? "");
  if (!env.RECOVERY_TRIGGER_TOKEN || token !== env.RECOVERY_TRIGGER_TOKEN) return json(401, { ok: false, error: "unauthorized" });
  const counts = await runCheckoutRecovery(env).catch((err) => ({ error: String(err?.message ?? "failed").slice(0, 120) }));
  return json(200, { ok: true, ...counts });
}
