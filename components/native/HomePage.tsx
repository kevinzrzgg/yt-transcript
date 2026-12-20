import type { SiteConfig, Route } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { RichText } from "../site/PolicyParts";
import { PageShell } from "../site/SiteChrome";
import { HeroTool, Section, Closing, Faq } from "@/components/Layout";
import YtTranscriptTool from "./YtTranscriptTool";

type Props = { route: Route; content: PageContent; config: SiteConfig };

export default function HomePage({ route, content, config }: Props) {
  const language = config.language || "en";
  const ui = uiStringsFor(language);
  const sections = content.sections ?? [];
  const faq = content.faq ?? [];
  return (
    <PageShell config={config} path={route.path} language={language}>
      <HeroTool id="tool" title={content.h1 ?? "Yt Transcript"} lead={content.heroText}>
        <YtTranscriptTool ui={ui} />
      </HeroTool>
      {sections.map((section, i) => (
        <Section key={section.id} id={section.id} title={section.title}>
          {section.body ? <RichText text={section.body} /> : null}
          {section.steps?.length ? (
            <ol className="home-steps">
              {section.steps.map((step) => (
                <li key={step.title}>
                  <b>{step.title}</b>
                  <RichText text={step.body} />
                </li>
              ))}
            </ol>
          ) : null}
          {section.items?.length ? (
            <ul className="home-list">
              {section.items.map((item) => (
                <li key={typeof item === "string" ? item : item.title}>
                  <b>{typeof item === "string" ? "" : item.title}</b>
                  {typeof item === "string" ? item : <RichText text={item.body} />}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      ))}
      {faq.length ? <Faq items={faq} /> : null}
      <Closing title={ui.backToTool} action={<a className="button-primary" href="#tool">{ui.go}</a>} />
    </PageShell>
  );
}
