// The map: where in the world the items of the last days are about. Open to anyone, like the Digest: it is counts and links from what the
// analysis already kept. Pick a country (on the map or in the list) and its most important items come up beside it.
import Link from 'next/link';
import { connection } from 'next/server';
import { getMap, getMapCountry } from '../lib/api';
import * as f from '../lib/format';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { MapView } from './MapView';
import { mapHref, MEASURES, PERIODS, type View, valueOf } from './params';

export async function MapPage({ view }: { view: View }) {
  await connection();
  const { days, measure, country } = view;
  const [map, picked] = await Promise.all([getMap(days), country ? getMapCountry(country, days) : null]);
  const ranked = [...map.countries].sort((a, b) => valueOf(b, measure) - valueOf(a, measure) || b.items - a.items);
  return (
    <>
      <Header place={{ section: 'map' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Map</h1>
          <span className="info">
            <button type="button" className="info-icon" aria-label="About this page">i</button>
            <span className="info-tip" role="tooltip">
              The countries the items of the last days are about. Only items the analysis kept (the ones the digests are made of) count, and
              a country is one the analysis tagged on the item, so an item about two countries counts in both. Darker means more items, or
              more items rated 7 or more out of 10 (how serious), whichever you pick. Click a country to see its most important items.
            </span>
          </span>
          <div className="segmented" role="group" aria-label="Period">
            {PERIODS.map((d) => (
              <Link key={d} href={mapHref({ ...view, days: d })} aria-current={d === days}>{d === 1 ? 'Today' : `${d} days`}</Link>
            ))}
          </div>
          <div className="segmented map-measure" role="group" aria-label="Shade by">
            {MEASURES.map((m) => (
              <Link key={m.key} href={mapHref({ ...view, measure: m.key })} aria-current={m.key === measure}>{m.label}</Link>
            ))}
          </div>
        </div>
      </div>
      <div className="page st-main map-page">
        <div className="map-board">
          {map.countries.length === 0 ? (
            <p className="muted">Nothing kept in this period yet.</p>
          ) : (
            <MapView countries={map.countries} measure={measure} days={days} picked={country} />
          )}
        </div>
        <aside className="map-side">
          {picked ? (
            <>
              <div className="map-side-head">
                <h2>{picked.name}</h2>
                <Link href={mapHref({ ...view, country: null })} className="muted">All countries</Link>
              </div>
              {picked.items.length === 0 && <p className="muted">Nothing kept about this country in this period.</p>}
              <ol className="map-items">
                {picked.items.map((it) => (
                  <li key={it.id}>
                    <span className="map-imp mono" title="Importance, 1 to 10">{it.importance}</span>
                    <div>
                      <div className="map-item-title">
                        {it.url ? <a href={it.url} target="_blank" rel="noreferrer">{it.title || it.summary.slice(0, 100)}</a> : it.title || it.summary.slice(0, 100)}
                      </div>
                      <div className="muted map-item-meta">
                        {f.sourceName(it.source)} · {f.ITEM_KIND_LABEL[it.kind]} · {f.dayMonthTime(it.publishedAt)} UTC
                        {it.discussionUrl && <> · <a href={it.discussionUrl} target="_blank" rel="noreferrer">discussion</a></>}
                      </div>
                      {it.summary && <p className="map-item-summary">{it.summary}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <>
              <h2>Most covered</h2>
              <ol className="map-rank">
                {ranked.slice(0, 15).map((c) => (
                  <li key={c.code}>
                    <Link href={mapHref({ ...view, country: c.code })}>
                      <span>{c.name}</span>
                      <span className="muted mono">{c.items} · {c.important}</span>
                    </Link>
                  </li>
                ))}
              </ol>
              <p className="muted map-legend">items · rated 7 or more (of 10)</p>
            </>
          )}
        </aside>
      </div>
    </>
  );
}
