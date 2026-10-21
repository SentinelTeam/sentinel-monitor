// The map: where in the world the items of the last days are about. Open to anyone, like the Digest: it is counts and links from what the
// analysis already kept. Pick a country on the map and its most important items come up beside it.
import Link from 'next/link';
import { connection } from 'next/server';
import { getMap, getMapCountry } from '../lib/api';
import * as f from '../lib/format';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { MapFrame } from './MapFrame';
import { MapLegend } from './MapLegend';
import { MapView } from './MapView';
import { mapHref, MEASURES, PERIODS, type View } from './params';
import { buildShading, canCompare } from './scale';

export async function MapPage({ view }: { view: View }) {
  await connection();
  const { days, measure, country } = view;
  const [map, picked] = await Promise.all([getMap(days, measure === 'change'), country ? getMapCountry(country, days) : null]);
  const comparable = measure !== 'change' || canCompare(map.countries); // the analysis has not run long enough to have a period before this one
  const shading = buildShading(map.countries, measure, days);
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
              a country is one the analysis tagged on the item, so an item about two countries counts in both. How many and how
              serious go from green (a little) through yellow and orange to deep red (the most), and each step is several times the one before so
              that a few big countries do not make everything else look alike (the legend says what each step is). What's new compares with the
              same number of days just before: red for more items, green for fewer, gray for about the same, blank where there are too few to say. Click a country to see its most important items.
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
      <MapFrame>
        {map.countries.length === 0 ? (
          <p className="muted map-empty">Nothing kept in this period yet.</p>
        ) : !comparable ? (
          <p className="muted map-empty">
            There is no earlier period to compare with: the analysis has not been running long enough to have {days === 1 ? 'a day' : `${days} days`} before these. Try a shorter period.
          </p>
        ) : (
          <>
            <MapView countries={map.countries} shading={shading} measure={measure} days={days} picked={country} />
            <MapLegend legend={shading.legend} count={measure !== 'change'} />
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
