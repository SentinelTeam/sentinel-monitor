// The map itself: every country an SVG path, shaded by its severity level (map/scale.ts), and a link to the same page with that country picked.
// Drawn on the server; ZoomableMap, which holds the paths, only lets the browser zoom and move them. The title of each path is the hover text.
import Link from 'next/link';
import type { MapCountry } from '../../api/contract';
import { worldShapes } from './geo';
import { mapHref, type View } from './params';
import type { Shading } from './scale';
import { ZoomableMap } from './ZoomableMap';

export function MapView({ countries, shading, view }: { countries: MapCountry[]; shading: Shading; view: View }) {
  const byNumeric = new Map(countries.flatMap((c) => (c.numeric ? [[c.numeric, c] as const] : [])));
  return (
    <ZoomableMap>
      {worldShapes().map((s) => {
        const c = byNumeric.get(s.numeric);
        if (!c)
          return (
            <path key={s.numeric} d={s.d} className="map-land none">
              <title>{s.name}</title>
            </path>
          );
        const path = (
          <path d={s.d} className={`map-land ${shading.classOf(c)}${view.country === c.code ? ' picked' : ''}`}>
            <title>{shading.text(c)}</title>
          </path>
        );
        // A country the filter leaves out is only on the map to show where it is: no link.
        if (!shading.shown(c)) return <g key={s.numeric}>{path}</g>;
        return (
          <Link
            key={s.numeric}
            href={mapHref({ ...view, country: view.country === c.code ? null : c.code, place: null })}
            aria-label={shading.label(c)}
          >
            {path}
          </Link>
        );
      })}
    </ZoomableMap>
  );
}
