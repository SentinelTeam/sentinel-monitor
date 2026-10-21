// What the shades mean, in numbers: the steps from the most at the top, each a swatch and what it stands for, and a blank one for "nothing"
// (on a count; on a change, blank is "too few to say", which the note explains). In the map's corner, by the buttons. Drawn on the server
// from the same Shading the map is.
import type { Legend } from './scale';

export function MapLegend({ legend, count }: { legend: Legend; count: boolean }) {
  return (
    <div className="map-key" role="group" aria-label="Legend">
      <div className="map-key-title">{legend.title}</div>
      <ol className="map-key-steps">
        {[...legend.steps].reverse().map((s) => (
          <li key={s.cls}>
            <span className={`map-swatch ${s.cls}`} />
            <span>{s.label}</span>
          </li>
        ))}
        {count && (
          <li>
            <span className="map-swatch none" />
            <span>none</span>
          </li>
        )}
      </ol>
      {legend.note && <div className="map-key-note muted">{legend.note}</div>}
    </div>
  );
}
