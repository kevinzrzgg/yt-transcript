// The site's own API: contact, events, and the account and payment routes
// the plan declares. Google sign-in runs on the owner's own client
// (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET, backend/auth.mjs) and turns on
// the moment those secrets are on the Worker. Selling is not connected yet:
// those routes answer 503 not_connected, so a visitor never meets raw JSON —
// except the billing portal (backend/pay.mjs), which the pricing page links
// and which hands subscribers to the hosted portal and everyone else to the
// contact page.
import { handleTranscript } from "./transcript.mjs";
import { transcribePost, transcribeJobGet } from "./transcribe.mjs";
import { authConfig, authRoute } from "./auth.mjs";
import { payPortal, payStatus, payPlan, payRestore, payCheckout, payReturn, payWebhook, payAbandonedSummary, payRecoveryRun } from "./pay.mjs";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const rid = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
const now = () => Date.now();

// Per-isolate rate limit: 60 transcript reads a minute per visitor IP.
const buckets = new Map();
function limited(ip) {
  const t = now();
  for (const [k, v] of buckets) if (t - v.start > 60000) buckets.delete(k);
  const b = buckets.get(ip) ?? { start: t, n: 0 };
  b.n += 1; buckets.set(ip, b);
  return b.n > 60;
}

async function contact(request, env) {
  if (!env.DB) return json(503, { ok: false, error: "not_connected" });
  let data;
  try { data = await request.json(); } catch { return json(400, { ok: false, error: "invalid" }); }
  const name = String(data.name ?? "").trim().slice(0, 120), email = String(data.email ?? "").trim().slice(0, 200), message = String(data.message ?? "").trim().slice(0, 8000), page = String(data.page ?? "/").slice(0, 200);
  if (!message || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(400, { ok: false, error: "invalid" });
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id,path,payload,created_at) VALUES (?,?,?,?)")
    .bind(`msg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, page, JSON.stringify({ name, email, message }), now()).run();
  return json(200, { ok: true, stored: true });
}

async function events(request, env, ctx) {
  if (request.method !== "POST") return json(405, { error: "method" });
  const probe = request.headers.get("x-shipsite-probe") === "1" || request.headers.get("x-shipsite-qa-visit");
  let body;
  try { body = await request.json(); } catch { return json(400, { error: "invalid" }); }
  const name = String(body?.name ?? ""), path = String(body?.path ?? "").slice(0, 200), props = body?.props && typeof body.props === "object" ? { ...body.props } : {};
  if (!/^[a-z][a-z0-9_]{0,47}$/i.test(name)) return json(400, { error: "invalid" });
  if (probe) props.probe = 1;
  const sid = String(body?.sid ?? "").slice(0, 64);
  delete props.sid; delete props.attempt_id; // identifiers stay out of props; the visit id goes in its own column
  if (!env.DB) return json(202, { ok: true });
  // A public visitor cannot write the server's own funnel events.
  if (/^(purchase|refund|paid_task|checkout_started|checkout_completed|trial_task)$/.test(name)) return json(202, { ok: true });
  ctx.waitUntil(env.DB.prepare("INSERT INTO shipsite_events (id,name,path,props,occurred_at,sid,created_at) VALUES (?,?,?,?,?,?,?)").bind(`evt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, name, path, JSON.stringify(props), now(), sid || null, now()).run().catch(() => null));
  return json(202, { ok: true });
}

const notConnected = () => json(503, { error: "not_connected", message: "Selling is not connected on this site yet." });

export async function apiRoute(request, env, ctx) {
  const { pathname } = new URL(request.url);
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  if (pathname === "/api/transcript") return request.method === "GET" ? handleTranscript(request, env, ctx, { limited: limited(ip) }) : json(405, { error: "method" });
  if (pathname === "/api/transcribe") return request.method === "POST" ? transcribePost(request, env, ctx) : json(405, { error: "method" });
  if (pathname.startsWith("/api/transcribe/")) return request.method === "GET" ? transcribeJobGet(request, env) : json(405, { error: "method" });
  if (pathname === "/api/_site/contact") return request.method === "POST" ? contact(request, env) : json(405, { error: "method" });
  if (pathname === "/api/_site/events") return events(request, env, ctx);
  if (pathname === "/api/auth/config") return authConfig(request, env);
  if (pathname.startsWith("/api/auth/")) return authRoute(request, env, ctx);
  if (pathname === "/api/pay/status") return payStatus(request, env);
  if (pathname === "/api/pay/plan") return payPlan(request, env);
  if (pathname === "/api/pay/checkout") return request.method === "GET" ? payCheckout(request, env, ctx) : json(405, { error: "method" });
  if (pathname === "/api/pay/return") return payReturn(request, env, ctx);
  if (pathname === "/api/pay/webhook") return request.method === "POST" ? payWebhook(request, env, ctx) : json(405, { error: "method" });
  if (pathname === "/api/pay/portal") return payPortal(request, env, ctx);
  if (pathname === "/api/pay/restore") return request.method === "POST" ? payRestore(request, env) : json(405, { error: "method" });
  // Checkout recovery: GET answers aggregate counts only (funnel step 8);
  // POST runs one token-gated recovery pass (mark abandoned, one reminder).
  if (pathname === "/api/pay/abandoned") return request.method === "GET" ? payAbandonedSummary(request, env) : request.method === "POST" ? payRecoveryRun(request, env) : json(405, { error: "method" });
  if (pathname.startsWith("/api/pay/")) return json(503, { error: "not_connected", message: "Plans are not connected on this site yet." });
  return json(404, { error: "not_found" });
}
