'use client';
// The part of the map that runs in the browser: the wheel or a pinch zooms, a drag moves the map, and three buttons zoom and reset. The
// countries themselves are drawn on the server and come in as `children`; this only moves the layer they sit in (an attribute set
// directly, so a zoom never re-renders the page), and the zoom survives a click on a country, as the page around it changes.
import { select } from 'd3-selection';
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom';
import { useEffect, useRef, type ReactNode } from 'react';
import { MAP_HEIGHT, MAP_WIDTH } from './size';

const MAX_ZOOM = 14;

export function ZoomableMap({ children }: { children: ReactNode }) {
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const behavior = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, MAX_ZOOM])
      .extent([
        [0, 0],
        [MAP_WIDTH, MAP_HEIGHT],
      ])
      .translateExtent([
        [0, 0],
        [MAP_WIDTH, MAP_HEIGHT],
      ]) // the map cannot be dragged out of the frame
      .on('zoom', (e) => layer.current?.setAttribute('transform', e.transform.toString()));
    behavior.current = z;
    select(el).call(z).on('dblclick.zoom', null); // a double click on a country is two clicks on it, not a zoom
    return () => {
      select(el).on('.zoom', null);
    };
  }, []);

  const by = (k: number) => svg.current && behavior.current && select(svg.current).call(behavior.current.scaleBy, k);
  const reset = () =>
    svg.current && behavior.current && select(svg.current).call(behavior.current.transform, zoomIdentity);

  return (
    <>
      <svg
        ref={svg}
        className="map-svg"
        viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        role="img"
        aria-label="World map of the countries the items are about. Scroll to zoom, drag to move."
      >
        <g ref={layer}>{children}</g>
      </svg>
      <div className="map-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => by(1.6)} aria-label="Zoom in" title="Zoom in">
          +
        </button>
        <button type="button" onClick={() => by(1 / 1.6)} aria-label="Zoom out" title="Zoom out">
          −
        </button>
        <button type="button" onClick={reset} aria-label="Reset the zoom" title="Reset the zoom (show the whole world)">
          ⟲
        </button>
      </div>
    </>
  );
}
