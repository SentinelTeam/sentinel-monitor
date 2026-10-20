// The world as SVG paths, drawn on the server: no map library in the browser, no tiles, no key. The outlines are world-atlas's
// (Natural Earth, 1:110m, so the smallest countries are missing: the ranked list beside the map has them).
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { feature } from 'topojson-client';
import atlas from 'world-atlas/countries-110m.json';

export const MAP_WIDTH = 960;
export const MAP_HEIGHT = 500;

export interface Shape {
  numeric: string; // the ISO 3166 number, as the API's /map gives it ("364")
  name: string;
  d: string; // the path
}

let shapes: Shape[] | null = null;

// Once per server: the paths do not change.
export function worldShapes(): Shape[] {
  if (shapes) return shapes;
  const topology = atlas as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
  const world = feature(topology, topology.objects.countries);
  const land = world.features.filter((f) => f.id !== '010'); // Antarctica takes a fifth of the picture and nobody tags it
  const path = geoPath(geoNaturalEarth1().fitSize([MAP_WIDTH, MAP_HEIGHT], { type: 'FeatureCollection', features: land })).digits(1); // a tenth of a pixel is plenty, and halves the page
  shapes = land.flatMap((f) => {
    const d = path(f);
    return d && f.id !== undefined ? [{ numeric: String(f.id), name: f.properties.name, d }] : [];
  });
  return shapes;
}

// How dark a country is, 0 (no items) to 5, from its value against the highest. The root makes a country with a few items visible next to
// one with a hundred: on a straight scale most of the map would be the palest shade.
export function shade(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(1, Math.min(5, Math.ceil(Math.sqrt(value / max) * 5)));
}
