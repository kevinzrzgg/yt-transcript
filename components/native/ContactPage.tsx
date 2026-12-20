import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { Closing } from "../Layout";
import { PageShell } from "../site/SiteChrome";
import { RichText, SectionBlocks } from "../site/PolicyParts";
import { uiStringsFor } from "../../lib/ui-strings";

/** Contact: what to send, then the form, then the answers. */
export default function ContactPage({ config, content }: { config: SiteConfig; content: any }) {
  const ui = uiStringsFor(config.language || "en");
  return (
    <PageShell config={config} path="/contact/">
      <div className="ss-lines contact-hero">
        <h1>{content.h1}</h1>
        <p><RichText text={content.heroText} /></p>
      </div>
      <SectionBlocks section={content.sections[0]} />
      <form className="contact-form" data-shipsite-contact>
        <div>
          <label htmlFor="cf-message">{ui.contactMessage}</label>
          <textarea id="cf-message" name="message" required rows={7} />
        </div>
        <div>
          <label htmlFor="cf-email">{ui.contactEmail}</label>
          <input id="cf-email" type="email" name="email" required autoComplete="email" />
        </div>
        <button className="button-primary" type="submit">{ui.contactSend}</button>
        <p data-shipsite-status role="status" aria-live="polite" />
      </form>
      {content.sections.slice(1).map((s: any) => <SectionBlocks key={s.id} section={s} />)}
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
