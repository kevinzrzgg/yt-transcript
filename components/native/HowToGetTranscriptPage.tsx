"use client";

import { Fragment, useEffect } from "react";
import type { PageContent } from "../../lib/content";
import type { Route, SiteConfig } from "../../lib/site-config";
import { Closing, Cards, Faq, HeroTool, Points, Section } from "../Layout";
import { PageShell } from "../site/SiteChrome";
import { DataTable, RichText } from "../site/PolicyParts";
import { uiStringsFor } from "../../lib/ui-strings";

type Props = { route: Route; content: PageContent; config: SiteConfig };

/** Approved prose split at blank lines; single line breaks kept (cue lines in examples). */
function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((block, i) => (
        <p key={i}>
          {block.split(/\n/).map((line, j) => (
            <Fragment key={j}>
              {j > 0 ? <br /> : null}
              <RichText text={line} />
            </Fragment>
          ))}
        </p>
      ))}
    </>
  );
}

/** The how-to page: the tool under the H1, then the six opening answers, then the rest of the guide. */
export default function HowToGetTranscriptPage({ route, content, config }: Props) {
  const language = config.language || "en";
  const ui = uiStringsFor(language);
  const sections = content.sections ?? [];
  const faq = content.faq ?? [];
  const hint = content.heroText?.split(/(?<=\.)\s/)[0] ?? "";
  const toolCta = content.heroText?.split(/(?<=\.)\s/).slice(1).join(" ") ?? "";
  const updated = config.routes.find((r) => r.path === route.path)?.lastModified;
  useEffect(() => {
    document.body.classList.add("page-how-to");
    return () => document.body.classList.remove("page-how-to");
  }, []);
  return (
    <PageShell config={config} path={route.path} language={language}>
      <HeroTool
        id="tool"
        title={<>{content.h1}<span className="guide-tool-hint">{hint}</span></>}
      >
        <div className="ss-tool guide-tool-cta">
          <p>{toolCta}</p>
          <a className="button-primary" href="/">{ui.backToTool}</a>
        </div>
      </HeroTool>
      {updated ? <p className="policy-updated">{ui.lastUpdated} <time dateTime={updated}>{updated}</time></p> : null}
      {sections.map((section) => (
        <Section key={section.id} id={section.id} title={section.title}>
          {section.body ? <Prose text={section.body} /> : null}
          {section.table ? <DataTable table={section.table} /> : null}
          {section.steps?.length ? (
            <Points
              ordered
              items={section.steps.map((s) => ({ title: s.title, text: <Prose text={s.body} />, key: s.title }))}
            />
          ) : null}
          {section.items?.length ? (
            <Cards>
              {section.items.map((it) => (
                <article key={it.title} className="ss-card">
                  {it.title ? <h3>{it.title}</h3> : null}
                  {it.body ? <Prose text={it.body} /> : null}
                </article>
              ))}
            </Cards>
          ) : null}
        </Section>
      ))}
      {faq.length ? <Faq items={faq} /> : null}
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/">{ui.backToTool}</a>} />
    </PageShell>
  );
}
