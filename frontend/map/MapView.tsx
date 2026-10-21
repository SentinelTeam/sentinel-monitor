// The map itself: every country an SVG path, shaded by the measure (map/scale.ts), and a link to the same page with that country picked.
// Drawn on the server; ZoomableMap, which holds the paths, only lets the browser zoom and move them. The title of each path is the hover text.
import Link from 'next/link';
import type { MapCountry } from '../../api/contract';
import { worldShapes } from './geo';
import { mapHref, type Measure } from './params';
import type { Shading } from './scale';
import { ZoomableMap } from './ZoomableMap';

export function MapView({ countries, shading, measure, days, picked }: { countries: MapCountry[]; shading: Shading; measure: Measure; days: number; picked: string | null }) {
  const byNumeric = new Map(countries.flatMap((c) => (c.numeric ? [[c.numeric, c] as const] : [])));
  return (
    <ZoomableMap>
      {worldShapes().map((s) => {
        const c = byNumeric.get(s.numeric);
        if (!c) return <path key={s.numeric} d={s.d} className="map-land none"><title>{s.name}</title></path>;
        const cls = shading.classOf(c);
        const path = (
          <path d={s.d} className={`map-land ${cls}${picked === c.code ? ' picked' : ''}`}>
            <title>{shading.text(c)}</title>
          </path>
        );
        // A country with nothing to show is not a link: there is nothing behind it.
        if (c.items === 0) return <g key={s.numeric}>{path}</g>;
        return (
          <Link key={s.numeric} href={mapHref({ days, measure, country: picked === c.code ? null : c.code })} aria-label={shading.text(c)}>
            {path}
          </Link>
        );
      })}
    </ZoomableMap>
  );
}
