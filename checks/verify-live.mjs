// Yt Transcript: drives the tool for real on the deployed site in Chromium and WebKit.
import { chromium, webkit } from "playwright";

const URL_BASE = process.env.SHIPSITE_URL;
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const VIDEO = "https://www.youtube.com/watch?v=jNQXAC9IVRw";

const controls = [], downloads = [], overflow = [], consoleErrors = [], failedRequests = [];
let allOk = true;
const note = (name, ok, detail) => { controls.push({ name, ok, detail }); if (!ok) allOk = false; };

async function runFlow(page, label, phone) {
  await page.goto(URL_BASE + "/", { waitUntil: "load" });
  const input = page.locator("#url");
  await input.waitFor();
  await input.fill(VIDEO);
  await input.press("Enter");
  const out = page.locator("[data-tool-output]");
  await page.waitForFunction(() => document.querySelector("[data-tool-output] .cues") || document.querySelector(".tool-error"), null, { timeout: 90000 });
  const err = await page.locator(".tool-error").count();
  if (err) { note(`${label} run`, false, (await page.locator(".tool-error").innerText()).slice(0, 80)); return; }
  const text = await out.innerText();
  note(`${label} run`, /Me at the zoo/i.test(text) && /0:01/.test(text) && /elephant/i.test(text), text.slice(0, 60).replace(/\n/g, " "));
  // search
  await page.locator("input[type=search]").fill("elephant");
  const hits = await page.locator(".cues .hit").count();
  note(`${label} search`, hits >= 1, `${hits} hits`);
  await page.locator("input[type=search]").fill("");
  // timestamps toggle
  const before = await page.locator(".cues").innerText();
  await page.locator(".check input[type=checkbox]").click();
  const after = await page.locator(".cues").innerText();
  note(`${label} timestamps`, before !== after, "lines change");
  await page.locator(".check input[type=checkbox]").click();
  // downloads
  for (const fmt of ["TXT", "SRT", "VTT"]) {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.locator(`button:has-text("Download ${fmt}")`).click()]);
    const p = await dl.path();
    const { readFileSync } = await import("fs");
    const buf = readFileSync(p);
    const head = buf.subarray(0, 40).toString("utf8");
    const okType = fmt === "SRT" ? /^\d+\n/m.test(head) : fmt === "VTT" ? head.startsWith("WEBVTT") : head.length > 20;
    downloads.push({ name: fmt, ok: buf.length > 50 && okType, type: head.slice(0, 12).replace(/\n/g, "|"), bytes: buf.length });
    if (!(buf.length > 50 && okType)) allOk = false;
  }
  await page.locator("button:has-text(" + /copy/i.source + ")").first().click().catch(() => {});
  // invalid input
  await input.fill("hello there");
  await input.press("Enter");
  await page.waitForSelector(".tool-error", { timeout: 15000 });
  note(`${label} invalid`, /youtube link/i.test(await page.locator(".tool-error").innerText()), "error shown");
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (sw > 0) overflow.push(`${label}: ${sw}px`);
}

async function main() {
  const browser = BROWSER === "webkit" ? await webkit.launch() : await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !/Report Only|report-only/.test(m.text())) consoleErrors.push(m.text().slice(0, 100)); });
  page.on("requestfailed", (r) => { if (r.url().startsWith(URL_BASE)) failedRequests.push(r.url()); });
  page.on("response", (r) => { if (r.url().startsWith(URL_BASE) && r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });
  await runFlow(page, "desktop", false);
  // first-screen geometry after a run
  await page.goto(URL_BASE + "/", { waitUntil: "load" });
  await page.locator("#url").fill(VIDEO);
  await page.locator("#url").press("Enter");
  await page.waitForSelector("[data-tool-output] .cues", { timeout: 90000 });
  const fits = await page.evaluate(() => ["#url", "[data-tool-output]"].map((s) => document.querySelector(s).getBoundingClientRect().bottom));
  note("first screen", await page.evaluate(() => document.querySelector("#url").getBoundingClientRect().bottom < innerHeight), fits.map(Math.round).join(","));
  for (const p of ["/pricing/", "/contact/", "/privacy/", "/terms/", "/refund-policy/", "/cookies/", "/refund/"]) {
    const r = await page.goto(URL_BASE + p, { waitUntil: "load" });
    const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (r.status() !== 200 || sw > 0 || (await page.locator("h1").count()) < 1) { overflow.push(`${p} status ${r.status()} sw ${sw}`); allOk = false; }
  }
  // contact form
  await page.goto(URL_BASE + "/contact/", { waitUntil: "load" });
  await page.fill("textarea[name=message]", "verify-live test message");
  await page.fill("input[name=email]", "qa@example.com");
  await page.click("form[data-shipsite-contact] button[type=submit]");
  await page.waitForFunction(() => document.querySelector("[data-shipsite-status]")?.textContent?.trim(), null, { timeout: 15000 });
  note("contact form", true, (await page.locator("[data-shipsite-status]").innerText()).slice(0, 60));
  if (BROWSER === "chromium") {
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mctx.addInitScript(() => { delete Navigator.prototype.gpu; });
    await runFlow(await mctx.newPage(), "phone", true);
    await mctx.close();
  }
  await browser.close();
  const result = { controls, downloads, overflow, consoleErrors, failedRequests };
  console.log("VERIFY_LIVE " + JSON.stringify(result));
  process.exit(allOk && overflow.length === 0 && consoleErrors.length === 0 && failedRequests.length === 0 ? 0 : 1);
}
main().catch((e) => { console.log("VERIFY_LIVE " + JSON.stringify({ controls, downloads, overflow, consoleErrors: [String(e).slice(0, 120)], failedRequests })); process.exit(1); });
