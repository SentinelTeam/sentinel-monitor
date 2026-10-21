// What the colors mean: the levels from the most severe at the top, each a swatch, its name and the rule in words, and a blank one for "nothing".
// In the map's corner, by the buttons. Drawn on the server from the same Shading the map is.
import type { Legend } from './scale';

export function MapLegend({ legend }: { legend: Legend }) {
  return (
    <div className="map-key" role="group" aria-label="Legend">
      <div className="map-key-title">{legend.title}</div>
      <ol className="map-key-steps">
        {[...legend.steps].reverse().map((s) => (
          <li key={s.cls}>
            <span className={`map-swatch ${s.cls}`} />
            <span>
              <strong>{s.label}</strong> <span className="muted">{s.detail}</span>
            </span>
          </li>
        ))}
        <li>
          <span className="map-swatch none" />
          <span className="muted">nothing kept</span>
        </li>
      </ol>
    </div>
  );
}
