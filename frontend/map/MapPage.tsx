// The map: where in the world the items of the last days are about. Open to anyone, like the Digest: it is counts and links from what the
// analysis already kept. Pick a country on the map and its most important items come up beside it.
import Link from 'next/link';
import { connection } from 'next/server';
import { getMap, getMapCountry } from '../lib/api';
import * as f from '../lib/format';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { LEVELS } from '../../api/map-level';
import { worldShapes } from './geo';
import { MapFrame } from './MapFrame';
import { MapLegend } from './MapLegend';
import { MapView } from './MapView';
import { mapHref, PERIODS, toggleLevel, type View } from './params';
import { buildShading } from './scale';

export async function MapPage({ view }: { view: View }) {
  await connection();
  const { days, country, levels } = view;
  const [map, picked] = await Promise.all([getMap(days), country ? getMapCountry(country, days) : null]);
  const shading = buildShading(map, levels, new Set(worldShapes().map((s) => s.numeric)));
  const hrefs = Object.fromEntries(LEVELS.map((l) => [l, mapHref({ ...view, levels: toggleLevel(levels, l) })])) as Record<(typeof LEVELS)[number], string>;
  return (
    <>
      <Header place={{ section: 'map' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Map</h1>
          <span className="info">
            <button type="button" className="info-icon" aria-label="About this page">i</button>
            <span className="info-tip" role="tooltip">
              How severe each country is, from the items of the last days. Only items the analysis kept (the ones the digests are made of) count, and
              a country is one the analysis tagged on the item, so an item about two countries counts in both. A country is Critical when
              several independent sources (outlets, subreddits, accounts) rated an item 9 or 10 in the last days, High for a 9 or 10 that fewer
              say or that is older, Medium for 7 or 8, Low for 6. Nothing below 6 is kept. A lone 10 does not make a country Critical, and blank means
              nothing was kept about it, not that it is safe. Click a level in the legend to show only that one. Click a country to see its most important items.
            </span>
          </span>
          <div className="segmented" role="group" aria-label="Period">
            {PERIODS.map((d) => (
              <Link key={d} href={mapHref({ ...view, days: d })} aria-current={d === days}>{d === 1 ? 'Today' : `${d} days`}</Link>
            ))}
          </div>
        </div>
      </div>
      <MapFrame>
        {map.countries.length === 0 ? (
          <p className="muted map-empty">Nothing kept in this period yet.</p>
        ) : (
          <>
            <MapView countries={map.countries} shading={shading} view={view} />
            <MapLegend legend={shading.legend} shown={levels} hrefs={hrefs} clear={mapHref({ ...view, levels: [] })} />
          </>
        )}
        {picked && (
          <details className="map-panel" open>
            <summary>
              <h2>{picked.name}</h2>
            </summary>
            <Link href={mapHref({ ...view, country: null })} className="muted map-back">← All countries</Link>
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
          </details>
        )}
      </MapFrame>
    </>
  );
}
