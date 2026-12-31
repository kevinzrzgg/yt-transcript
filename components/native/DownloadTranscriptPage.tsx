import { Fragment } from "react";
import type { PageContent } from "../../lib/content";
import type { Route, SiteConfig } from "../../lib/site-config";
import { HeroTool, Cards, Faq, Section, Closing } from "../Layout";
import { PageShell } from "../site/SiteChrome";
import { DataTable, RichText } from "../site/PolicyParts";
import { uiStringsFor } from "../../lib/ui-strings";

type Props = { route: Route; content: PageContent; config: SiteConfig };

type Cta = { label: string; href: string; primary?: boolean };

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

/** The download guide: it explains the takeaway job and hands the reader to the tool's own page; the format examples after, questions last. */
export default function DownloadTranscriptPage({ route, content, config }: Props) {
  const language = config.language || "en";
  const ui = uiStringsFor(language);
  const sections = content.sections ?? [];
  const faq = content.faq ?? [];
  const ctas = (content as { ctas?: Cta[] }).ctas ?? [];
  const updated = config.routes.find((r) => r.path === route.path)?.lastModified;
  return (
    <PageShell config={config} path={route.path} language={language}>
      <HeroTool id="tool" title={content.h1} lead={content.heroText}>
        <div className="ss-tool guide-tool-cta">
          <p>{ui.useFreeLine}</p>
          <a className="button-primary" href="/#tool">{ui.backToTool}</a>
        </div>
      </HeroTool>
      {updated ? <p className="policy-updated">{ui.lastUpdated} <time dateTime={updated}>{updated}</time></p> : null}
      {ctas.length ? (
        <div className="ss-lines hero-ctas">
          {ctas.map((cta) => (
            <a key={cta.label} href={cta.href} className={cta.primary ? "button-primary" : "btn-secondary"}>
              {cta.label}
            </a>
          ))}
        </div>
      ) : null}
      {sections.map((section) => (
        <Section key={section.id} id={section.id} title={section.title}>
          {section.body ? <Prose text={section.body} /> : null}
          {section.table ? <DataTable table={section.table} /> : null}
          {section.steps?.length ? (
            <ol className="home-steps">
              {section.steps.map((step) => (
                <li key={step.title}>
                  <b>{step.title}</b>
                  <div className="home-step-body"><Prose text={step.body} /></div>
                </li>
              ))}
            </ol>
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
      <Closing id="use" title={ui.backToTool} line={ui.downloadClosingLine}
        action={<a className="button-primary" href="/#tool">{ui.go}</a>} />
    </PageShell>
  );
}
