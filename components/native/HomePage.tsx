import type { SiteConfig, Route } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import { DataTable, RichText } from "../site/PolicyParts";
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
          {section.table ? <DataTable table={section.table} /> : null}
          {section.steps?.length ? (
            <ol className="home-steps">
              {section.steps.map((step) => (
                <li key={step.title}>
                  <b>{step.title}</b>
                  <div className="home-step-body"><RichText text={step.body} />{step.detail ? <p className="home-step-detail">{step.detail}</p> : null}</div>
                </li>
              ))}
            </ol>
          ) : null}
          {section.id === "how-it-works" ? (
            <figure className="home-example" aria-label="Example of the cue lines a transcript is made of">
              <figcaption>
                The cue lines a read returns — a timestamp and its sentence. A shortened example from{" "}
                <a href="https://www.youtube.com/watch?v=jNQXAC9IVRw" target="_blank" rel="noopener noreferrer">“Me at the zoo”</a>,
                YouTube's first video, 19 seconds long:
              </figcaption>
              <div className="example-cues">
                <p><time>0:00</time><span>all right, so here we are in front of the elephants</span></p>
                <p><time>0:04</time><span>the cool thing about these guys is that they have really, really long trunks</span></p>
                <p><time>0:09</time><span>and that's pretty much all there is to say</span></p>
              </div>
            </figure>
          ) : null}
          {section.id === "text-only" ? (
            <figure className="home-example" aria-label="A plain-text read with the Timestamps switch off">
              <figcaption>
                A read of{" "}
                <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" target="_blank" rel="noopener noreferrer">“Never Gonna Give You Up”</a>
                {" "}with the Timestamps switch off — plain text, no clock. A shortened example:
              </figcaption>
              <div className="example-cues example-plain">
                <p><span>We're no strangers to love</span></p>
                <p><span>You know the rules and so do I</span></p>
                <p><span>Never gonna give you up, never gonna let you down</span></p>
              </div>
            </figure>
          ) : null}
          {section.id === "formats" ? (
            <figure className="home-example home-formats" aria-label="The takeaways the result carries: Copy, TXT, SRT and VTT, with or without timestamps">
              <figcaption>
                Every takeaway sits on the result itself: copy the whole transcript, or save it as TXT, SRT
                or VTT — the Timestamps switch decides whether the cue times ride along.
              </figcaption>
              <div className="formats-bar" aria-hidden="true">
                <span className="format-chip is-primary">Copy</span>
                <span className="format-chip">TXT</span>
                <span className="format-chip">SRT</span>
                <span className="format-chip">VTT</span>
                <span className="format-switch">Timestamps</span>
              </div>
            </figure>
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
      <Closing id="closing" title={ui.backToTool} action={<a className="button-primary" href="#tool">{ui.go}</a>} />
    </PageShell>
  );
}
