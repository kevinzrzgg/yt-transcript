"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";

import { AccountArea } from "../AccountArea";
import { ShipsiteHeaderMenu } from "../ShipsiteHeaderMenu";

type Props = { config: SiteConfig; path?: string; currentPath?: string; language?: string };

/** The pricing contract's tier ids, for the header's plan line. */
const TIER_NAMES: Record<string, string> = {
  pro: "Pro", pro_yearly: "Pro (yearly)", studio: "Studio", studio_yearly: "Studio (yearly)", day_pass: "31-Day Pass",
};

/** The brand mark: a caption line with a brick timestamp block. */
export function BrandMark({ name, className }: { name: string; className?: string }) {
  return (
    <Link href="/" className={className ? `brand ${className}` : "brand"} aria-label={name}>
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="28" height="28">
        <rect x="8" y="14" width="14" height="14" rx="3" fill="var(--accent)" />
        <rect x="27" y="16" width="29" height="5" rx="2.5" fill="currentColor" />
        <rect x="27" y="25" width="20" height="5" rx="2.5" fill="currentColor" />
        <rect x="8" y="36" width="36" height="5" rx="2.5" fill="currentColor" />
        <rect x="8" y="45" width="24" height="5" rx="2.5" fill="currentColor" />
      </svg>
      <span>{name}</span>
    </Link>
  );
}

export function SiteHeader({ config, path, currentPath, language }: Props) {
  const ui = uiStringsFor(language);
  const fromRoute = usePathname();
  path = currentPath ?? path ?? (fromRoute ? fromRoute.replace(/\/$/, "") + "/" : "/");
  const [open, setOpen] = useState(false);
  const name = (config.brandLogo as {name?: string} | undefined)?.name ?? config.title ?? "Yt Transcript";
  return (
    <header className="site-header">
      <div className="site-header-row" style={{ flexWrap: "nowrap" }}>
        <BrandMark name={name} />
        <nav aria-label="Main" className="site-nav" id="site-menu" data-open={open ? "" : undefined}>
          {config.nav.map((item) => (
            <Link key={item.href} href={item.href} aria-current={path === item.href ? "page" : undefined} onClick={() => setOpen(false)}>
              {item.label}
            </Link>
          ))}
          {/* The row keeps the tool and Pricing; every other entry lives in one
              expandable second-level menu, and each page is also in the footer. */}
          {(config.navGroups ?? []).map((group) => (
            <ShipsiteHeaderMenu key={group.label} className="ss-header-group">
              <summary>{group.label}</summary>
              <div className="ss-header-drop">
                {group.items.map((item) => (
                  <Link key={item.href} href={item.href} aria-current={path === item.href ? "page" : undefined} onClick={() => setOpen(false)}>
                    {item.label}
                  </Link>
                ))}
              </div>
            </ShipsiteHeaderMenu>
          ))}
        </nav>
        <AccountArea planName={(id) => TIER_NAMES[id] ?? id} />
        <button
          type="button"
          className="menu-toggle"
          aria-expanded={open}
          aria-controls="site-menu"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? ui.close : ui.menu}
        </button>
      </div>
    </header>
  );
}

export function SiteFooter({ config, language }: { config: SiteConfig; language?: string }) {
  const ui = uiStringsFor(language);
  const name = (config.brandLogo as {name?: string} | undefined)?.name ?? config.title ?? "Yt Transcript";
  const note = config.footerNote;
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <BrandMark name={name} />
          {note ? <p>{note}</p> : null}
        </div>
        {(config.footerGroups ?? []).map((group) => (
          <div className="site-footer-group" key={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="site-footer-small">
        <span>© {year} {name}</span>
      </div>
    </footer>
  );
}

/** Skip link every page puts first. */
export function SkipLink({ language }: { language?: string }) {
  const ui = uiStringsFor(language);
  return (
    <a className="skip-link" href="#main">
      {ui.skip}
    </a>
  );
}

export function PageShell({ config, path, language, children }: Props & { children: ReactNode }) {
  return (
    <>
      <SkipLink language={language} />
      <SiteHeader config={config} currentPath={path} language={language} />
      <main id="main">{children}</main>
      <SiteFooter config={config} language={language} />
    </>
  );
}
