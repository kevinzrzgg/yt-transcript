import type { SiteConfig } from "../../lib/site-config";
import type { PageContent } from "../../lib/content";
import { Closing, Faq, PlanCard, Plans, Section } from "../Layout";
import RestorePurchase from "./RestorePurchase";
import RemindOptIn from "./RemindOptIn";
import { PageShell } from "../site/SiteChrome";
import { RichText, SectionBlocks } from "../site/PolicyParts";
import { uiStringsFor } from "../../lib/ui-strings";
import { ShipsitePlanAction } from "../ShipsitePlanAction";

/** Pricing as a rate card: the plans first, the comparison after, questions last. */
export default function PricingPage({ config, content }: { config: SiteConfig; content: any }) {
  const ui = uiStringsFor(config.language || "en");
  const updated = config.routes.find((r) => r.path === "/pricing/")?.lastModified;
  const planSection = content.sections.find((s: any) => s.id === "plans");
  const rest = content.sections.filter((s: any) => s.id !== "plans");
  const byTitle = new Map<string, any>((planSection?.items ?? []).map((it: any) => [it.title, it]));
  const bodyOf = (title: string) => <RichText text={byTitle.get(title)?.body ?? ""} />;

  // The owner's reference image: no shared Monthly/Yearly switcher above the
  // cards — each paid card carries its own small Annual switch. The switch
  // swaps that card between the monthly tier and the annual tier: its price,
  // per-month note, terms and checkout link. Both variants stay in the HTML,
  // so every tier (pro, pro-annual, studio, studio-annual, minutes-pass) keeps
  // its checkout link in the served page; the card's CSS shows the one the
  // switch selects. Default is monthly, with the intro first-month price.
  const annualSwitch = (id: string) => (
    <label className="plan-billing">
      <input type="checkbox" id={id} className="plan-billing-input" />
      Annual
    </label>
  );

  return (
    <PageShell config={config} path="/pricing/">
      <div className="ss-lines pricing-hero">
        <h1>{content.h1}</h1>
        <p><RichText text={content.heroText} /></p>
        {updated ? <p className="policy-updated">{ui.lastUpdated} <time dateTime={updated}>{updated}</time></p> : null}
      </div>
      <Section id="plans" title={planSection?.title}>
        <RichText text={planSection?.body ?? ""} />
        <Plans>
          <PlanCard name="Free" price="$0" terms={bodyOf("Free")} />
          {/* Pro and Studio swap whole reading blocks with their Annual switch,
              so each billing variant gets its own terms paragraph: the visible
              paragraph holds only the text the visitor reads, keeping the
              measure at 45-90 characters a line (pricing reading rhythm). */}
          <article className="ss-plan">
            <h3 className="ss-plan-name">Pro</h3>
            <p className="ss-plan-price">
              <span className="ss-plan-amount"><span className="when-month">$1.39</span><span className="when-year">$5.83</span></span>
              <span className="ss-plan-period"><span className="when-month">/mo first month</span><span className="when-year">/mo</span></span>
            </p>
            <p className="ss-plan-terms when-month">{bodyOf("Pro")}</p>
            <p className="ss-plan-terms when-year"><span className="ss-small">Billed yearly.</span> {bodyOf("Pro (yearly)")}</p>
            {annualSwitch("billing-pro")}
            <ShipsitePlanAction>
              <a className="button-primary when-month" href="/api/pay/checkout?plan=pro" data-shipsite-checkout="true" data-product="pro">Get Pro</a>
              <a className="button-primary when-year" href="/api/pay/checkout?plan=pro-annual" data-shipsite-checkout="true" data-product="pro-annual">Get Pro yearly</a>
            </ShipsitePlanAction>
          </article>
          <article className="ss-plan">
            <h3 className="ss-plan-name">Studio</h3>
            <p className="ss-plan-price">
              <span className="ss-plan-amount"><span className="when-month">$18</span><span className="when-year">$15</span></span>
              <span className="ss-plan-period"><span className="when-month">/mo</span><span className="when-year">/mo</span></span>
            </p>
            <p className="ss-plan-terms when-month">{bodyOf("Studio")}</p>
            <p className="ss-plan-terms when-year"><span className="ss-small">Billed yearly.</span> {bodyOf("Studio (yearly)")}</p>
            {annualSwitch("billing-studio")}
            <ShipsitePlanAction>
              <a className="button-primary when-month" href="/api/pay/checkout?plan=studio" data-shipsite-checkout="true" data-product="studio">Get Studio</a>
              <a className="button-primary when-year" href="/api/pay/checkout?plan=studio-annual" data-shipsite-checkout="true" data-product="studio-annual">Get Studio yearly</a>
            </ShipsitePlanAction>
          </article>
          <PlanCard name="31-Day Pass" price="$15" period="once" terms={bodyOf("31-Day Pass")}
            action={<a className="button-primary" href="/api/pay/checkout?plan=minutes-pass" data-shipsite-checkout="true" data-product="minutes-pass">Buy the 31-Day Pass</a>} />
        </Plans>
        <RemindOptIn />
        <p className="ss-small">
          Already on a paid plan?{" "}
          <a href="/api/pay/portal" data-shipsite-billing-portal="true">Manage or cancel your subscription</a>{" "}
          — the portal's plan page shows your next renewal date and your past charges.
        </p>
        <p className="ss-small">
          Paid without signing in? <RestorePurchase />
        </p>
      </Section>
      {rest.map((s: any) => <SectionBlocks key={s.id} section={s} />)}
      <Faq items={content.faq} />
      <Closing id="use" title={ui.useFreeTitle} line={ui.useFreeLine}
        action={<a className="button-primary" href="/#tool">{ui.backToTool}</a>} />
    </PageShell>
  );
}
