"use client";

import { useState } from "react";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

// The checkout reminder opt-in: one unticked checkbox beside one email box,
// under the plan cards. Ticking it (and giving an address) is the only thing
// that attaches consent to a checkout; the links below then carry
// remind=yes&email=... to the checkout route, which stores the consent with
// the order. Leaving it unticked sends nothing and the buyer is never
// contacted. Nothing is pre-ticked and nothing else changes the links.
export default function RemindOptIn() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);

  const apply = (nextEmail: string, nextConsent: boolean) => {
    for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-shipsite-checkout]")) {
      const href = a.getAttribute("href") ?? "";
      const url = new URL(href, window.location.origin);
      url.searchParams.delete("remind");
      url.searchParams.delete("email");
      if (nextConsent && EMAIL.test(nextEmail.trim())) {
        url.searchParams.set("remind", "yes");
        url.searchParams.set("email", nextEmail.trim());
      }
      a.setAttribute("href", url.pathname + url.search);
    }
  };

  return (
    <div className="reminder-optin">
      <label className="reminder-optin-email">
        <span>Email for the reminder</span>
        <input
          type="email"
          name="reminder-email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => { setEmail(e.target.value); apply(e.target.value, consent); }}
        />
      </label>
      <label className="reminder-optin-consent">
        <input
          type="checkbox"
          name="reminder-consent"
          checked={consent}
          onChange={(e) => { setConsent(e.target.checked); apply(email, e.target.checked); }}
        />
        Email me one reminder if I start checkout and don't finish it. One email only, only if the checkout is left unpaid.
      </label>
      {!consent ? <p className="ss-small">Optional. Unticked by default — without it no reminder email is ever sent.</p> : null}
    </div>
  );
}
