import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { Closing, Faq } from "../Layout";
import { PageShell } from "../site/SiteChrome";
import { RichText, SectionBlocks, UpdatedLine } from "../site/PolicyParts";
import { uiStringsFor } from "../../lib/ui-strings";

/** the policy as a clause ledger with a jump list */
export default function PrivacyPage({ config, content }: { config: SiteConfig; content: any }) {
  const ui = uiStringsFor(config.language || "en");
  return (
    <PageShell config={config} path="/privacy/">
      <div className="ss-lines policy-hero">
        <h1>{content.h1}</h1>
        <p><RichText text={content.heroText} /></p>
        <UpdatedLine content={content} />
      </div>
      <nav className="policy-index" aria-label="On this page">{content.sections.map((s: any) => <a key={s.id} href={"#" + s.id}>{s.title}</a>)}</nav>
      {content.sections.map((s: any) => <SectionBlocks key={s.id} section={s} />)}
      {content.faq?.length ? <Faq items={content.faq} /> : null}
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
