// lib/shipsite-funnel.js — the selling funnel's one delegate.
//
// Platform-owned: the platform's build writes this file from shared/selling-funnel.ts
// (FUNNEL_RUNTIME_SOURCE) into every tree. That step never ran in this tree (the module
// was missing and the build failed "Can't resolve '../lib/shipsite-funnel'"), so this
// reconstruction follows the platform's contract (.shipsite/plan/owner-accounts.md,
// "The selling funnel") exactly; the platform's copy replaces it with the same API.
// Consumers (components/SiteEvents.tsx, lib/shipsite-events.ts): installShipsiteFunnel(track,
// mayReport), eventAliases, and the kit's track() reads window.__shipsiteFunnel?.ref
// (16 hex) to keep the CTA reference on later page_views.
//
// selling-funnel.v1: reports paywall_shown when a card marked data-shipsite-paywall is
// shown and cta_click when a control marked data-shipsite-cta is pressed, each with
// {moment, offer_id, variant}; the moment is the place (wait, limit, result, export,
// return, page), never the site's own reason code — an unlisted moment is dropped and
// the paywall reads as unmarked. Views of data-shipsite-proof and
// data-shipsite-review-prompt marks and answers on data-shipsite-reason buttons are
// reported the same way. Same-origin /api/pay/checkout links gain offer, variant and
// moment. Only in session mode after consent (window.__shipsiteConsent, which the
// kit's allowMeasurement sets only in session mode) a 16-hex reference is created per
// press: ref on the event, sfr on the link, window.__shipsiteFunnel.ref for the kit.
// The first install on a page wins.

export const eventAliases = {};

const MOMENTS = ["wait", "limit", "result", "export", "return", "page"];
const TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
let installed = false;

const tag = (value) => (typeof value === "string" && TAG.test(value) ? value : "");

const momentOf = (el) => {
  const value = el.getAttribute("data-shipsite-moment");
  return MOMENTS.indexOf(value) >= 0 ? value : "";
};

const consented = () => {
  try { return window.__shipsiteConsent === true; } catch (err) { return false; }
};

const freshRef = () => {
  const bytes = new Uint8Array(8);
  try { crypto.getRandomValues(bytes); }
  catch (err) { for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256); }
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
};

export function installShipsiteFunnel(track, mayReport) {
  if (installed || typeof window === "undefined" || typeof document === "undefined") return null;
  installed = true;
  const allowed = mayReport || (() => true);
  const say = (name, props) => {
    try { if (allowed()) track(name, props); } catch (err) { /* a bad listener never breaks the page */ }
  };
  const shown = new WeakSet();

  const propsOf = (el) => {
    const out = {};
    const moment = momentOf(el);
    if (moment) out.moment = moment;
    const offer = tag(el.getAttribute("data-shipsite-offer"));
    if (offer) out.offer_id = offer;
    const variant = tag(el.getAttribute("data-shipsite-variant"));
    if (variant) out.variant = variant;
    return out;
  };

  const visible = (el) => {
    try { return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden"; }
    catch (err) { return false; }
  };

  // Reports each marked card once per continuous show (a card hidden and shown again
  // reports again); a card that leaves the page lets its slot go.
  const scan = () => {
    const report = (el, name) => {
      if (visible(el)) {
        if (!shown.has(el)) { shown.add(el); say(name, propsOf(el)); }
      } else shown.delete(el);
    };
    document.querySelectorAll("[data-shipsite-paywall]").forEach((el) => report(el, "paywall_shown"));
    document.querySelectorAll("[data-shipsite-proof]").forEach((el) => report(el, "proof_shown"));
    document.querySelectorAll("[data-shipsite-review-prompt]").forEach((el) => report(el, "review_prompt_shown"));
  };
  let queued = 0;
  const queue = () => {
    if (queued) return;
    queued = window.setTimeout(() => { queued = 0; scan(); }, 60);
  };

  document.addEventListener("click", (event) => {
    const target = event.target;
    const el = target && target.closest ? target.closest("[data-shipsite-cta]") : null;
    if (el) {
      const now = Date.now();
      if (el.__shipsitePress && now - el.__shipsitePress < 1200) return;
      el.__shipsitePress = now;
      const props = propsOf(el);
      let ref = "";
      if (consented()) {
        ref = freshRef();
        props.ref = ref;
        try { window.__shipsiteFunnel = { ref }; } catch (err) { /* stay page-safe */ }
      }
      say("cta_click", props);
      const a = el.closest("a[href]");
      if (!a) return;
      let url;
      try { url = new URL(a.href, location.href); } catch (err) { return; }
      if (url.origin !== location.origin || url.pathname.indexOf("/api/pay/checkout") !== 0) return;
      const p = url.searchParams;
      const offer = tag(el.getAttribute("data-shipsite-offer"));
      if (offer && !p.has("offer")) p.set("offer", offer);
      const variant = tag(el.getAttribute("data-shipsite-variant"));
      if (variant && !p.has("variant")) p.set("variant", variant);
      const moment = momentOf(el);
      if (moment && !p.has("moment")) p.set("moment", moment);
      if (ref && !p.has("sfr")) p.set("sfr", ref);
      const next = url.pathname + (p.toString() ? "?" + p.toString() : "") + url.hash;
      if (next !== a.getAttribute("href")) a.setAttribute("href", next);
      return;
    }
    const reason = target && target.closest ? target.closest("[data-shipsite-reason]") : null;
    if (reason) {
      const code = tag(reason.getAttribute("data-shipsite-reason"));
      if (code) say("feedback_answer", { reason: code });
    }
  }, true);

  let observer = null;
  try {
    observer = new MutationObserver(queue);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
  } catch (err) { observer = null; }
  document.addEventListener("visibilitychange", queue, { passive: true });
  scan();
  window.setTimeout(scan, 300);
  window.setTimeout(scan, 1500);
  window.setTimeout(scan, 4000);
  return { scan, stop() { if (observer) observer.disconnect(); } };
}
