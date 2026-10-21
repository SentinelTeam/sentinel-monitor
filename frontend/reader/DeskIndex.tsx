// A row of links under the page header, one per desk, that jump to that desk's section further down the page. The sections carry the
// same ids (deskId), so a link to "#desk-iran" also works when shared.
import * as f from '../lib/format';

// "country:IRN" is not a nice thing to put in a link: "desk-country-irn".
export const deskId = (desk: string) =>
  `desk-${desk
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')}`;

type Group = { title?: string; desks: { desk: string; label: string; count: number }[] };

export function DeskIndex({ groups, unit }: { groups: Group[]; unit: string }) {
  const shown = groups.filter((g) => g.desks.length > 0);
  if (shown.length === 0) return null;
  return (
    <nav className="desk-index" aria-label="Jump to a desk">
      {shown.map((g, i) => (
        <div key={i} className="desk-index-group">
          {g.title && <span className="desk-index-title">{g.title}</span>}
          {g.desks.map((d) => (
            <a key={d.desk} href={`#${deskId(d.desk)}`} title={f.plural(d.count, unit)}>
              {d.label} <span className="mono muted">{d.count}</span>
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}
