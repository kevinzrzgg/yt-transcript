"use client";
// The owner's analytics tags, from lib/site-config.json (analyticsTags).
// Shipsite keeps that object current; this component only loads what it finds.
// Production builds only: a preview build measures nothing and stays clean.
// Renders nothing — each tag is appended to document.head as a script element,
// and the vendor's bootstrap runs as ordinary code in the effect (never as
// inline script text, so the CSP manifest has nothing new to hash).
// Every address in this file is one of the sanctioned vendor bootstraps:
// googletagmanager.com (GA4 / GTM), clarity.ms, static.cloudflareinsights.com,
// and the Plausible script URL the config itself supplies.
import { useEffect } from "react";
import { siteConfig, isPreviewDeployment } from "@/lib/site-config";

type AnalyticsTags = {
  ga4?: string;
  gtm?: string;
  clarity?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

function addScript(src: string, attrs: Record<string, string> = {}): void {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export function AnalyticsTags(): null {
  useEffect(() => {
    if (isPreviewDeployment()) return;
    const tags = siteConfig.analyticsTags as AnalyticsTags | undefined;
    if (!tags || typeof tags !== "object") return;
    const w = window as any;
    // One load per document even if the layout remounts on a client navigation.
    if (w.__analyticsTagsLoaded) return;
    w.__analyticsTagsLoaded = true;
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () {
        w.dataLayer.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      addScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }
    if (tags.clarity) {
      w.clarity =
        w.clarity ||
        function (...args: unknown[]) {
          (w.clarity.q = w.clarity.q || []).push(args);
        };
      addScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }
    if (tags.cloudflare) {
      addScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }
    const plausible = tags.plausible;
    if (plausible?.src) {
      try {
        if (new URL(plausible.src).protocol === "https:") {
          addScript(plausible.src, { "data-domain": plausible.domain ?? "" });
        }
      } catch {
        // An invalid configured URL is skipped, never loaded.
      }
    }
  }, []);
  return null;
}
