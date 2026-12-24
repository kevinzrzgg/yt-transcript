import type { ReactNode } from "react";
import type { PageContent, PageSection, PageTable } from "../../lib/content";

/** Approved copy set as reading text: [label](href) and **strong** only. */
export function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      const href = m[2];
      const external = /^https?:\/\//.test(href) && !href.includes(location_Host());
      parts.push(
        <a key={i++} href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
          {m[1]}
        </a>,
      );
    } else parts.push(<strong key={i++}>{m[3]}</strong>);
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

// Server render has no location; an external host is simply one that is not a site path.
function location_Host() {
  return "";
}

export function DataTable({ table }: { table: PageTable }) {
  // Tables with an unnamed row-header column (pricing comparison) carry one cell
  // more than there are named columns and get an empty corner header cell, so
  // every plan name lines up over its own column. Tables whose first column is
  // named (Cookie, Plan) have exactly one cell per column and need no corner.
  const needsCorner = table.rows.some((row) => row.cells.length === table.columns.length + 1);
  return (
    <div className="ss-scroll policy-table">
      <table>
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            {needsCorner ? <th scope="col"></th> : null}
            {table.columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.cells.join("|")}>
              {row.cells.map((cell, n) => (n === 0 ? <th key={n} scope="row"><RichText text={cell} /></th> : <td key={n}><RichText text={cell} /></td>))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.lastCheckedAt ? (
        <p className="policy-checked">
          Checked <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time>.
        </p>
      ) : null}
    </div>
  );
}

export function SectionBody({ body }: { body?: string }) {
  return (
    <>
      {body ? (
        <p>
          <RichText text={body ?? ""} />
        </p>
      ) : null}
    </>
  );
}

export type PolicyProps = { content: PageContent };

export function UpdatedLine({ content }: { content: PageContent }) {
  const d = (content as { lastCheckedAt?: string; updatedAt?: string; date?: string }).lastCheckedAt;
  return d ? <p className="policy-updated">Last updated <time dateTime={d}>{d}</time></p> : null;
}

import { Cards, Points, Section } from "../Layout";

/** One content section as the kit draws it: its paragraph first, then cards, numbered steps or a table. */
export function SectionBlocks({ section }: { section: any }) {
  const s = section;
  return (
    <Section id={s.id} title={s.title}>
      {s.body ? <SectionBody body={s.body} /> : null}
      {s.table ? <DataTable table={s.table} /> : null}
      {s.steps ? <Points ordered items={s.steps} /> : null}
      {s.items ? <Cards>{s.items.map((it: any) => (
        <article key={it.title ?? it.body} className="ss-card">
          {it.title ? <h3>{it.title}</h3> : null}
          <SectionBody body={it.body} />
        </article>
      ))}</Cards> : null}
    </Section>
  );
}
