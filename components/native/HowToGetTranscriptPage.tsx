import { Fragment } from "react";
import type { PageContent } from "../../lib/content";
import type { Route, SiteConfig } from "../../lib/site-config";
import { Closing, Cards, Faq, Points, Section } from "../Layout";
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

/** The how-to guide: the methods first (cards), troubleshooting after, questions last. */
export default function HowToGetTranscriptPage({ route, content, config }: Props) {
  const language = config.language || "en";
  const ui = uiStringsFor(language);
  const sections = content.sections ?? [];
  const faq = content.faq ?? [];
  const updated = config.routes.find((r) => r.path === route.path)?.lastModified;
  const ctas = (content as { ctas?: { label: string; href: string; primary?: boolean }[] }).ctas ?? [];
  return (
    <PageShell config={config} path={route.path}>
      <div className="ss-lines pricing-hero">
        <h1>{content.h1}</h1>
        <p><RichText text={content.heroText} /></p>
        {updated ? <p className="policy-updated">{ui.lastUpdated} <time dateTime={updated}>{updated}</time></p> : null}
        {ctas.length ? (
          <div className="hero-ctas">
            {ctas.map((cta) => (
              <a key={cta.label} href={cta.href} className={cta.primary ? "button-primary" : "ss-secondary"}>
                {cta.label}
              </a>
            ))}
          </div>
        ) : null}
      </div>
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
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
