"use client";

import { useState } from "react";

// The guest's way back in: a purchase made without an account is matched
// server-side to the signed-in Google account's email. Without a session the
// visitor is first sent through sign-in (P30) and returns to this page.
export default function RestorePurchase() {
  const [state, setState] = useState<"idle" | "working" | "restored" | "none" | "error">("idle");

  const restore = async () => {
    setState("working");
    try {
      const res = await fetch("/api/pay/restore", { method: "POST", credentials: "same-origin" });
      if (res.status === 401) {
        window.location.assign("/api/auth/google/start?return_to=/pricing/");
        return;
      }
      const body = await res.json().catch(() => ({}));
      setState(body?.restored ? "restored" : "none");
    } catch {
      setState("error");
    }
  };

  return (
    <span className="restore-purchase">
      <button type="button" className="link-button" data-shipsite-restore-purchase onClick={restore} disabled={state === "working"}>
        {state === "working" ? "Checking your account\u2026" : "Restore a purchase"}
      </button>
      {state === "restored" ? <span role="status"> — your paid plan is on this account again.</span> : null}
      {state === "none" ? <span role="status"> — no paid plan is recorded for this account\u2019s email.</span> : null}
      {state === "error" ? <span role="status"> — that did not go through; try again.</span> : null}
    </span>
  );
}
