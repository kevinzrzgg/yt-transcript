import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { Closing, Faq, PlanCard, Plans, Section } from "../Layout";
import { PageShell } from "../site/SiteChrome";
import { RichText, SectionBlocks } from "../site/PolicyParts";
import { uiStringsFor } from "../../lib/ui-strings";

/** Pricing as a rate card: the plans first, the comparison after, questions last. */
export default function PricingPage({ config, content }: { config: SiteConfig; content: any }) {
  const ui = uiStringsFor(config.language || "en");
  const updated = config.routes.find((r) => r.path === "/pricing/")?.lastModified;
  const prices: Record<string, [string, string | null]> = {
    Free: ["$0", null], Pro: ["$1.39", "/mo first month"], "Pro (yearly)": ["$5.83", "/mo"],
    Studio: ["$18", "/mo"], "Studio (yearly)": ["$15", "/mo"], "31-Day Pass": ["$15", "once"],
  };
  // The pricing contract's tier ids: every tier for sale gets its own
  // checkout link, the monthly and the annual tier alike.
  const tierOf: Record<string, string> = {
    Pro: "pro", "Pro (yearly)": "pro_yearly", Studio: "studio", "Studio (yearly)": "studio_yearly", "31-Day Pass": "day_pass",
  };
  const cta: Record<string, string> = {
    Pro: "Get Pro", "Pro (yearly)": "Get Pro yearly", Studio: "Get Studio",
    "Studio (yearly)": "Get Studio yearly", "31-Day Pass": "Buy the 31-Day Pass",
  };
  const planSection = content.sections.find((s: any) => s.id === "plans");
  const rest = content.sections.filter((s: any) => s.id !== "plans");
  return (
    <PageShell config={config} path="/pricing/">
      <div className="ss-lines pricing-hero">
        <h1>{content.h1}</h1>
        <p><RichText text={content.heroText} /></p>
        {updated ? <p className="policy-updated">{ui.lastUpdated} <time dateTime={updated}>{updated}</time></p> : null}
      </div>
      <Section id="plans" title={planSection?.title}>
        <RichText text={planSection?.body ?? ""} />
        <Plans periods={{ month: "Monthly", year: "Yearly" }}>
          {planSection?.items?.map((it: any) => (
            <PlanCard key={it.title} name={it.title} price={prices[it.title]?.[0] ?? ""} period={prices[it.title]?.[1]} billing={/yearly/i.test(it.title ?? "") ? "year" : "month"}
              terms={<RichText text={it.body} />}
              action={tierOf[it.title] ? (
                <a className="button-primary" href={`/api/pay/checkout?plan=${tierOf[it.title]}`} data-shipsite-checkout="true" data-product={tierOf[it.title]}>
                  {cta[it.title] ?? "Get started"}
                </a>
              ) : undefined} />
          ))}
        </Plans>
      </Section>
      {rest.map((s: any) => <SectionBlocks key={s.id} section={s} />)}
      <Faq items={content.faq} />
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
