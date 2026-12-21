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
          {section.id === "formats" ? (
            <figure className="home-example" aria-label="The takeaway actions a read transcript shows beside its text">
              <figcaption>
                Everything the tool shows has its takeaway on the same card — Copy puts the whole transcript on your
                clipboard, the Timestamps switch decides whether the lines keep their cue times, and the downloads save
                it as a TXT, SRT or VTT file:
              </figcaption>
              <div className="example-cues">
                <p><time>0:09</time><span>and that's pretty much all there is to say</span></p>
              </div>
              <div className="takeaway-actions">
                <span className="takeaway-chip">Copy</span>
                <span className="takeaway-chip">Timestamps: on</span>
                <span className="takeaway-chip">Download TXT · SRT · VTT</span>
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
      <Closing title={ui.backToTool} action={<a className="button-primary" href="#tool">{ui.go}</a>} />
    </PageShell>
  );
}
