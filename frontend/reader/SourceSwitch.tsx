'use client';
// A digest read by source, daily or weekly: a row of its sources and, when one is chosen (?source=), its items instead of the
// points or storylines, under the same desks as the page without a source. Choosing one does not load the page again: the address
// is changed with the browser's history, which Next keeps in step with useSearchParams (Back and a shared link both work).
// Where the items come from:
//  - the daily: `lists`, every source's list, comes with the page (a day is a few hundred items), so a choice is immediate;
//  - the weekly: `load`. A week is thousands of items, too many to put in the page, so the items of a source are asked of the
//    API when it is chosen (it answers from memory) and kept for the rest of the visit.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { KeptItem } from '../../api/schemas';
import { getWeeklySourceItems } from '../lib/browserApi';
import * as f from '../lib/format';
import { byDesk, type SourceCount } from './bySource';
import { DeskIndex, deskId } from './DeskIndex';
import { Info, SourceView, type SourceItem } from './SourceView';

// `point` is what the item sits in, and the id to go to on the page: a point of the daily, a storyline of the weekly.
// `left`: the kept items the daily report left out (the weekly has none).
type List = {
  items: { id: string; item: SourceItem; point: { id: string; headline: string; desk: string } }[];
  left?: KeptItem[];
  labels?: Record<string, string>; // the names of these items' scopes, when they came with the list
};
type Lists = Record<string, List>;

export function SourceSwitch({
  groups,
  lists,
  load,
  desks,
  labels = {},
  index,
  children,
}: {
  groups: SourceCount[];
  lists?: Lists; // the daily: every list, with the page
  load?: { weekEnd: string; topic?: string }; // the weekly: which one to ask the API about
  desks: string[]; // the labels of the page's desks, in its order: a source's items are shown under them
  labels?: Record<string, string>; // the names of the items' scopes, for their tags
  index: React.ReactNode; // the row of desks: only with the points or storylines
  children: React.ReactNode; // the points or storylines
}) {
  const source = useSearchParams().get('source');
  const chosen = groups.find((g) => g.key === source);
  // The lists asked of the API so far, or why one could not be read.
  const [asked, setAsked] = useState<Record<string, List | { error: string }>>({});
  const asking = useRef(new Set<string>());
  const key = chosen?.key;
  const got = key ? (lists?.[key] ?? asked[key]) : undefined;
  const list = got && 'items' in got ? got : undefined;
  const failed = got && 'error' in got ? got.error : undefined;
  useEffect(() => {
    if (!key || !load || got || asking.current.has(key)) return;
    asking.current.add(key);
    getWeeklySourceItems(load.weekEnd, key, load.topic)
      .then((r): List => ({
        items: r.items.map(({ storyline, ...item }) => ({ id: item.key, item, point: storyline })),
        labels: r.scopeLabels,
      }))
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))
      .then((answer) => {
        asking.current.delete(key);
        setAsked((before) => ({ ...before, [key]: answer }));
      });
  }, [key, load, got]);
  const forget = (k: string) => setAsked(({ [k]: _gone, ...rest }) => rest);
  const sections = list ? byDesk(list.items, desks) : [];

  // After "in <point>" brought the points back, go to that point. In the weekly it is a closed line, perhaps under "Show all":
  // open it and what holds it.
  useEffect(() => {
    if (chosen || !window.location.hash) return;
    const target = document.getElementById(window.location.hash.slice(1));
    for (let el: HTMLElement | null = target; el; el = el.parentElement)
      if (el instanceof HTMLDetailsElement) el.open = true;
    target?.scrollIntoView();
  }, [chosen]);

  // A plain click changes the address in place; with a modifier key (a new tab) the link works as a link.
  const go = (to: string) => (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    window.history.pushState(null, '', to);
    if (!to.includes('#')) window.scrollTo({ top: 0 });
  };
  const all = () => window.location.pathname;

  return (
    <>
      {chosen ? (
        <DeskIndex
          unit="item"
          groups={[{ desks: sections.map((d) => ({ desk: d.desk, label: d.desk, count: d.rows.length })) }]}
        />
      ) : (
        index
      )}
      <nav className="desk-index" aria-label="Show one source">
        <div className="desk-index-group">
          <span className="desk-index-title">Sources</span>
          {chosen && (
            <a href="?" onClick={(e) => go(all())(e)}>
              all
            </a>
          )}
          {groups.map((g) => {
            const to = `?source=${encodeURIComponent(g.key)}`;
            return (
              <a
                key={g.key}
                href={to}
                onClick={go(to)}
                aria-current={g.key === chosen?.key ? 'true' : undefined}
                title={
                  f.plural(g.count, 'item') + ' in the report' + (g.left ? `, ${g.left} more kept and left out` : '')
                }
              >
                {g.label} <span className="mono muted">{g.count}</span>
                {g.left > 0 && <span className="mono dg-left">+{g.left}</span>}
              </a>
            );
          })}
        </div>
      </nav>

      {chosen && !list ? (
        <p className="muted dg-asking">
          {failed ? (
            <>
              The items of {chosen.label} could not be read ({failed}).{' '}
              <button type="button" className="link" onClick={() => forget(chosen.key)}>
                Try again
              </button>
            </>
          ) : (
            `Reading the items of ${chosen.label}…`
          )}
        </p>
      ) : chosen && list ? (
        <>
          {sections.map((d) => (
            <section key={d.desk} id={deskId(d.desk)} className="section" data-nav-section>
              <div className="section-head dg-section-head">
                <h2 className="section-title label-caps">{d.desk}</h2>
                <span className="section-count">{f.plural(d.rows.length, 'item')}</span>
              </div>
              <div className="dg-by-source">
                {d.rows.map((x) => (
                  <div key={x.id} data-nav>
                    <SourceView item={x.item} full={{ labels: list.labels ?? labels }} />
                    <div className="dg-in muted">
                      in{' '}
                      <a href={`#${x.point.id}`} onClick={(e) => go(`${all()}#${x.point.id}`)(e)}>
                        {x.point.headline}
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
          {list.left && list.left.length > 0 && (
            <section className="section" data-nav-section>
              <div className="section-head dg-section-head">
                <h2 className="section-title label-caps">Not in the report</h2>
                <span className="section-count">{f.plural(list.left.length, 'item')}</span>
                <Info>
                  These passed both checks that day, but the report takes only the items rated 7 or more, and those
                  rated 6 that the first check also scored high. The rest are kept, but are not in a report.
                </Info>
              </div>
              <div className="dg-by-source">
                {list.left.map((x) => (
                  <div key={x.id} data-nav>
                    <SourceView item={x} full={{ labels }} />
                    <div className="dg-in muted">
                      {x.reportDate ? (
                        <>
                          in the report of <Link href={`/digest/${x.reportDate}`}>{f.dayMonth(x.reportDate)}</Link>
                        </>
                      ) : (
                        'in no report yet'
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        children
      )}
    </>
  );
}
