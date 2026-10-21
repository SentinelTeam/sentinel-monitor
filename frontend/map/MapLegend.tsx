// What the colors mean: the levels from the most severe at the top, each a swatch, its name, the rule in words and how many countries are on
// the map at that level, and a blank one for "nothing". Each level is also a filter: a click shows only that level (a second level joins it, a
// click on one shown takes it off), as an address, so it is a link. In the map's corner, by the buttons. Drawn on the server from the same
// Shading the map is.
import Link from 'next/link';
import type { Level } from '../../api/map-level';
import type { Legend } from './scale';

export function MapLegend({
  legend,
  shown,
  hrefs,
  clear,
}: {
  legend: Legend;
  shown: Level[];
  hrefs: Record<Level, string>;
  clear: string;
}) {
  const filtering = shown.length > 0;
  return (
    <div className={`map-key${filtering ? ' filtering' : ''}`} role="group" aria-label="Legend">
      <div className="map-key-title">{legend.title}</div>
      <ol className="map-key-steps">
        {[...legend.steps].reverse().map((s) => {
          const on = !filtering || shown.includes(s.level);
          return (
            <li key={s.level} className={on ? 'on' : undefined}>
              <Link
                href={hrefs[s.level]}
                aria-pressed={filtering && on}
                title={on && filtering ? `Take ${s.label} off` : `Show only ${s.label}`}
              >
                <span className={`map-swatch ${s.cls}`} />
                <span className="map-key-text">
                  <strong>{s.label}</strong> <span className="muted">{s.detail}</span>
                </span>
                <span className="muted map-key-count">{s.count}</span>
              </Link>
            </li>
          );
        })}
        <li>
          <span className="map-key-row">
            <span className="map-swatch none" />
            <span className="muted map-key-text">nothing kept</span>
          </span>
        </li>
      </ol>
      {filtering && (
        <Link href={clear} className="map-key-clear muted">
          Show all levels
        </Link>
      )}
    </div>
  );
}
