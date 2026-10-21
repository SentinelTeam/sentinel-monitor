// The map itself: every country an SVG path, shaded by the measure, and a link to the same page with that country picked. Drawn on the
// server; ZoomableMap, which holds the paths, only lets the browser zoom and move them. The title of each path is the hover text.
import Link from 'next/link';
import type { MapCountry } from '../../api/contract';
import { plural } from '../lib/format';
import { shade, worldShapes } from './geo';
import { mapHref, type Measure, valueOf } from './params';
import { ZoomableMap } from './ZoomableMap';

export function MapView({ countries, measure, days, picked }: { countries: MapCountry[]; measure: Measure; days: number; picked: string | null }) {
  const byNumeric = new Map(countries.flatMap((c) => (c.numeric ? [[c.numeric, c] as const] : [])));
  const max = Math.max(0, ...countries.map((c) => valueOf(c, measure)));
  return (
    <ZoomableMap>
      {worldShapes().map((s) => {
        const c = byNumeric.get(s.numeric);
        if (!c) return <path key={s.numeric} d={s.d} className="map-land m-0"><title>{s.name}</title></path>;
        return (
          <Link key={s.numeric} href={mapHref({ days, measure, country: picked === c.code ? null : c.code })} aria-label={`${c.name}: ${plural(c.items, 'item')}`}>
            <path d={s.d} className={`map-land m-${shade(valueOf(c, measure), max)}${picked === c.code ? ' picked' : ''}`}>
              <title>{`${c.name}: ${plural(c.items, 'item')}, ${c.important} rated 7 or more`}</title>
            </path>
          </Link>
        );
      })}
    </ZoomableMap>
  );
}
