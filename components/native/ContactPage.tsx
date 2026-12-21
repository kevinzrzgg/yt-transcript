import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { Closing } from "../Layout";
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
      <SectionBlocks section={content.sections[0]} />
      <ContactForm language={config.language || "en"} />
      {content.sections.slice(1).map((s: any) => <SectionBlocks key={s.id} section={s} />)}
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
