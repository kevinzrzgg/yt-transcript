#!/usr/bin/env node
// Offline checkout contract harness for .shipsite/plan/offline-checkout.json.
// Runs with no network and no real keys: the Waffo call is intercepted by a
// mock provider (fetch is stubbed), the D1 binding is an in-memory stub, and
// the signing key is a throwaway RSA pair generated here. Tests:
//   1. exact mapping of every contract plan (tier, period, price, product);
//   2. checkout builds the provider request and persists the order;
//   3. rejection of unknown plans, wrong periods and missing prices.
// Usage: node checks/offline-checkout.mjs
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { payCheckout, payPlan, payRestore } from "../backend/pay.mjs";

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`ok   ${name}`); }
  else { failures.push(name); console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}

const contractPath = new URL("../.shipsite/plan/offline-checkout.json", import.meta.url);
const contract = JSON.parse(readFileSync(contractPath, "utf8"));
const plans = Array.isArray(contract.plans) ? contract.plans : [];
const expectedPeriod = (interval) => (interval === "none" ? "once" : interval);

// A throwaway signing key so waffo() can sign (nothing verifies it here).
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function makeEnv({ dropProductOf = null } = {}) {
  const env = {
    SHIPSITE_ENVIRONMENT: "preview",
    SHIPSITE_PROJECT_ID: "proj_offline",
    WAFFO_STORE_ID: "store_offline",
    PAYMENT_TEST_MERCHANT_ID: "merch_offline",
    PAYMENT_TEST_PRIVATE_KEY: PRIVATE_KEY,
    WAFFO_PRODUCT_PRO: "PROD_off_pro",
    WAFFO_PRODUCT_PRO_YEARLY: "PROD_off_pro_year",
    WAFFO_PRODUCT_STUDIO: "PROD_off_studio",
    WAFFO_PRODUCT_STUDIO_YEARLY: "PROD_off_studio_year",
    WAFFO_PRODUCT_DAY_PASS: "PROD_off_pass",
    WAFFO_COUPON_PRO: "COUPON_off_pro",
    // D1 stub: every statement is recorded, reads return nothing.
    DB: {
      prepared: [],
      prepare(sql) {
        const statement = {
          sql,
          args: [],
          bind(...args) { statement.args = args; return statement; },
          run: async () => { env.DB.prepared.push({ sql, args: statement.args }); return { success: true }; },
          first: async () => null,
          all: async () => ({ results: [] }),
        };
        return statement;
      },
    },
  };
  if (dropProductOf) delete env[dropProductOf];
  return env;
}

// The mock provider: captures every signed request and answers a hosted
// checkout URL. Nothing leaves the process.
const captured = [];
function resetCapture() { captured.length = 0; }
function installMockProvider() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    captured.push({ url: String(url), body: JSON.parse(init.body) });
    return {
      ok: true, status: 200,
      json: async () => ({ data: { checkoutUrl: "https://checkout.example.test/session/1", sessionId: "sess_1" } }),
    };
  };
  return () => { globalThis.fetch = realFetch; };
}

function ctx() {
  const waited = [];
  return { waitedUntil: waited, waitUntil: (p) => waited.push(p) };
}

const PRODUCT_OF = {
  pro: "WAFFO_PRODUCT_PRO",
  "pro-annual": "WAFFO_PRODUCT_PRO_YEARLY",
  studio: "WAFFO_PRODUCT_STUDIO",
  "studio-annual": "WAFFO_PRODUCT_STUDIO_YEARLY",
  "minutes-pass": "WAFFO_PRODUCT_DAY_PASS",
};

// Mapping rule the harness holds the code to: catalog price and period must
// equal the contract's amount and interval exactly (minutes-pass's interval
// "none" is the once pass, period "once").
async function mappingFails(plansToCheck) {
  const env = makeEnv();
  const answer = await payPlan(new Request("https://site.test/api/pay/plan"), env);
  const body = await answer.json();
  const catalog = Array.isArray(body.plans) ? body.plans : [];
  return plansToCheck.some((plan) => {
    const entry = catalog.find((p) => p.id === plan.planId);
    if (!entry) return true;
    return Number(entry.price_usd) !== Number(plan.amountUsd)
      || entry.billing_period !== expectedPeriod(plan.interval);
  });
}

async function main() {
  // --- rejection tests always run -------------------------------------
  const undo = installMockProvider();
  const restoreCapture = () => { captured.length = 0; };

  {
    const env = makeEnv();
    const answer = await payCheckout(
      new Request("https://site.test/api/pay/checkout?plan=pro-max", { headers: { cookie: "yt_guest=guest_fixture" } }),
      env, ctx(),
    );
    const body = await answer.json().catch(() => ({}));
    check("reject unknown plan", answer.status === 400 && body.error === "invalid_plan",
      `status=${answer.status} body=${JSON.stringify(body)}`);
    check("unknown plan reaches no provider", captured.length === 0, `captured=${captured.length}`);
  }

  {
    // A period the plan does not sell must not change what checkout charges:
    // pro is monthly, so ?period=year must still map to the monthly product
    // and period.
    const env = makeEnv();
    const answer = await payCheckout(
      new Request("https://site.test/api/pay/checkout?plan=pro&period=year", { headers: { cookie: "yt_guest=guest_fixture" } }),
      env, ctx(),
    );
    const payload = captured[0]?.body ?? {};
    check("wrong period is not honoured", answer.status === 302
      && payload.productId === env.WAFFO_PRODUCT_PRO
      && payload.metadata?.shipsite_period === "month",
      `status=${answer.status} payload=${JSON.stringify(payload)}`);
  }

  {
    // Missing price: without the product id the tier charges with, checkout
    // must refuse instead of asking the provider for anything.
    const env = makeEnv({ dropProductOf: PRODUCT_OF.pro });
    restoreCapture();
    const answer = await payCheckout(
      new Request("https://site.test/api/pay/checkout?plan=pro", { headers: { cookie: "yt_guest=guest_fixture" } }),
      env, ctx(),
    );
    const body = await answer.json().catch(() => ({}));
    check("reject missing price", answer.status === 503 && body.error === "not_connected",
      `status=${answer.status} body=${JSON.stringify(body)}`);
    check("missing price reaches no provider", captured.length === 0, `captured=${captured.length}`);
  }

  {
    // A contract entry whose interval disagrees with what the code sells is
    // a mapping failure: prove the checker rejects it, then that the real
    // contract passes.
    const wrong = plans.map((p) => (p.planId === "pro" ? { ...p, interval: "year" } : p));
    check("checker rejects wrong interval", await mappingFails(wrong));
    if (plans.length) check("real contract maps cleanly", !(await mappingFails(plans)));
  }

  // --- exact mapping + happy path only when the contract lists plans ---
  if (plans.length) {
    const env = makeEnv();
    const answer = await payPlan(new Request("https://site.test/api/pay/plan"), env);
    const body = await answer.json();
    const catalog = Array.isArray(body.plans) ? body.plans : [];
    for (const plan of plans) {
      const entry = catalog.find((p) => p.id === plan.planId);
      const period = entry ? expectedPeriod(plan.interval) : null;
      check(`catalog ${plan.planId} matches contract`,
        Boolean(entry) && Number(entry.price_usd) === Number(plan.amountUsd) && entry.billing_period === period,
        entry ? JSON.stringify({ price_usd: entry.price_usd, billing_period: entry.billing_period }) : "absent from catalog");
    }

    for (const plan of plans) {
      const productVar = PRODUCT_OF[plan.planId];
      if (!productVar) { check(`product var known for ${plan.planId}`, false); continue; }
      const orderEnv = makeEnv();
      const response = await payCheckout(
        new Request(`https://site.test/api/pay/checkout?plan=${plan.planId}`, { headers: { cookie: "yt_guest=guest_fixture" } }),
        orderEnv, ctx(),
      );
      const payload = captured.find((c) => c.body?.metadata?.shipsite_tier_id === plan.planId)?.body ?? {};
      const orderRow = orderEnv.DB.prepared.find((s) => /INSERT INTO shipsite_pay_orders/.test(s.sql));
      const cols = orderRow
        ? orderRow.sql.match(/\(([^)]*)\)/)[1].split(",").map((c) => c.trim().toLowerCase())
        : [];
      const amount = orderRow ? orderRow.args[cols.indexOf("amount")] : null;
      const regularAmount = orderRow ? orderRow.args[cols.indexOf("regular_amount")] : null;
      const intro = orderRow ? orderRow.args[cols.indexOf("intro")] : null;
      const contractAmount = Number(intro) ? Number(regularAmount) : Number(amount);
      check(`checkout ${plan.planId} maps exactly`,
        response.status === 302
        && payload.productId === orderEnv[productVar]
        && payload.metadata?.shipsite_project_id === orderEnv.SHIPSITE_PROJECT_ID
        && payload.metadata?.shipsite_tier_id === plan.planId
        && payload.metadata?.shipsite_period === expectedPeriod(plan.interval)
        && (payload.currency ?? "USD") === "USD",
        `status=${response.status} payload=${JSON.stringify(payload)}`);
      check(`checkout ${plan.planId} persists the contract amount`,
        Boolean(orderRow) && contractAmount === Number(plan.amountUsd),
        `amount=${amount} regular=${regularAmount} intro=${intro}`);
    }
  } else {
    console.log("note contract lists no plans — rejection tests only");
  }

  // Same hash backend/auth.mjs stores for a session token.
  const sha256Hex = async (value) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((b) => b.toString(16).padStart(2, "0")).join("");

  // 4. Restore across devices: the entitlement is bound to the verified
  // account's email, not to one device's session or cookie. Two fresh
  // sessions (different subs) signed in as the same Google email must both
  // get the paid plan; a session signed in as a different email must not.
  {
    const future = "2030-01-01T00:00:00Z";
    const entitlement = {
      id: "ent_1", user_sub: "sub_old", user_email: "buyer@example.com",
      buyer_email: "buyer@example.com", tier_id: "pro", status: "active", period_end: future,
    };
    const tokens = { buyerA: "tok_buyer_A", buyerB: "tok_buyer_B", other: "tok_other" };
    const sessions = {
      [await sha256Hex(tokens.buyerA)]: { user_sub: "sub_old", user_email: "buyer@example.com", expires_at: 4102444800000 },
      [await sha256Hex(tokens.buyerB)]: { user_sub: "sub_new", user_email: "buyer@example.com", expires_at: 4102444800000 },
      [await sha256Hex(tokens.other)]: { user_sub: "sub_other", user_email: "someone.else@example.com", expires_at: 4102444800000 },
    };
    const restoreEnv = {
      SHIPSITE_ENVIRONMENT: "preview",
      DB: {
        prepare(sql) {
          const statement = {
            bind(...args) { statement.args = args; return statement; },
            first: async () => {
              if (sql.includes("shipsite_sessions")) return sessions[String(statement.args[0])] ?? null;
              if (sql.includes("shipsite_entitlements")) {
                // Mirror the SQL's lower(buyer_email) = lower(?) filter.
                return String(statement.args[0] ?? "").toLowerCase() === "buyer@example.com" ? entitlement : null;
              }
              return null;
            },
            run: async () => ({ success: true }),
            all: async () => ({ results: [] }),
          };
          return statement;
        },
      },
    };
    const cookieOf = (tok) => ({ headers: new Headers({ cookie: `shipsite_session=${tok}` }) });
    const restore = async (tok) => {
      const answer = await payRestore(new Request("https://site.test/api/pay/restore", { method: "POST", ...cookieOf(tok) }), restoreEnv);
      return { status: answer.status, body: await answer.json() };
    };
    const onOldDevice = await restore(tokens.buyerA);
    const onNewDevice = await restore(tokens.buyerB);
    const wrongBuyer = await restore(tokens.other);
    check("restore returns the paid plan on the buying device",
      onOldDevice.body?.plan?.tier === "pro", JSON.stringify(onOldDevice));
    check("restore returns the same paid plan on another device (new session, same verified email)",
      onNewDevice.body?.restored === true && onNewDevice.body?.plan?.tier === "pro", JSON.stringify(onNewDevice));
    check("restore never grants to a different verified identity",
      wrongBuyer.body?.restored === false && wrongBuyer.body?.plan?.tier === "free", JSON.stringify(wrongBuyer));
  }

  undo();
  console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join("; ")}` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main();
