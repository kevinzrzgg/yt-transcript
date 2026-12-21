// The billing portal: GET /api/pay/portal. A signed-in subscriber with an
// active entitlement goes to the payment platform's hosted portal; everyone
// else (no session, no entitlement, no Waffo credentials, any failure) lands
// on the contact page, which already explains cancellation by email. Selling
// itself is not connected on this free-first site, so in practice the route
// hands every visitor to the contact page and never shows raw JSON.
import { createHash, createSign, createPrivateKey } from "node:crypto";
import { readSession as sessionOf } from "./auth.mjs";

const redirect = (location) =>
  new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });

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
// DER (pkcs8, falling back to pkcs1). These are the owner's PAYMENT_* /
// PAYMENT_TEST_* secrets; this file only reads them, never sets them.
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
async function waffo(env, path, payload) {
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

export async function payPortal(request, env, ctx) {
  const base = publicBase(request, env);
  const fallback = () => redirect(`${base}/contact/?manage=1`);
  try {
    const session = await sessionOf(request, env);
    if (!session || !env.DB) return fallback();
    // The same entitlement a paid plan route would read: this account (by
    // Google sub or buyer email) holds an active subscription whose period
    // has not ended.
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
