"use client";

import { useState, type FormEvent } from "react";
import { uiStringsFor } from "../../lib/ui-strings";

/** The contact form: posts to the site's own Worker, which stores the message. */
export default function ContactForm({ language }: { language?: string }) {
  const ui = uiStringsFor(language);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setState("sending");
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: String(data.get("message") ?? ""),
          email: String(data.get("email") ?? ""),
          page: "/contact/",
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) {
        setState("sent");
        form.reset();
      } else setState("error");
    } catch {
      setState("error");
    }
  }

  return (
    <form className="contact-form" data-shipsite-contact onSubmit={submit}>
      <div>
        <label htmlFor="cf-message">{ui.contactMessage}</label>
        <textarea id="cf-message" name="message" required rows={7} />
      </div>
      <div>
        <label htmlFor="cf-email">{ui.contactEmail}</label>
        <input id="cf-email" type="email" name="email" required autoComplete="email" />
      </div>
      <button className="button-primary" type="submit" disabled={state === "sending"}>
        {state === "sending" ? ui.contactSending : ui.contactSend}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {state === "sent" ? ui.contactSent : state === "error" ? ui.contactError : ""}
      </p>
    </form>
  );
}
