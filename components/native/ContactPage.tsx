import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { Closing, Section } from "../Layout";
import { PageShell } from "../site/SiteChrome";
import { RichText, SectionBlocks, UpdatedLine } from "../site/PolicyParts";
import ContactForm from "../site/ContactForm";
import { uiStringsFor } from "../../lib/ui-strings";

/** Contact: what to send, then the form, then the answers. */
export default function ContactPage({ config, content }: { config: SiteConfig; content: any }) {
  const ui = uiStringsFor(config.language || "en");
  return (
    <PageShell config={config} path="/contact/">
      <div className="ss-lines contact-hero">
        <h1>{content.h1}</h1>
        <p><RichText text={content.heroText} /></p>
        <UpdatedLine content={content} />
      </div>
      <Section id={content.sections[0].id} title={content.sections[0].title}>
        <RichText text={content.sections[0].body} />
        <div className="ss-scroll policy-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Message kind</th>
                <th scope="col">What to send</th>
              </tr>
            </thead>
            <tbody>
              {content.sections[0].items.map((it: any) => (
                <tr key={it.title}>
                  <th scope="row">{it.title}</th>
                  <td><RichText text={it.body} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <ContactForm language={config.language || "en"} />
      {content.sections.slice(1).map((s: any) => <SectionBlocks key={s.id} section={s} />)}
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
