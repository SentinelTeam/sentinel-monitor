import { expect, test } from 'vitest';
import { clustersWithOutliers, hdbscan } from './hdbscan';

// Three tight groups of four points on a line, far from each other.
const group = (at: number) => [0, 0.1, 0.2, 0.3].map((d) => [at + d, 0]);
const groups = [...group(0), ...group(10), ...group(20)];
// Two points far from everything: they leave before any cluster forms.
const points = [...groups, [-40, 0], [-30, 0]];

test('points that sit together get one label, and points far from everything are noise', () => {
  const labels = hdbscan(points, { minClusterSize: 3 });
  for (const start of [0, 4, 8]) expect(new Set(labels.slice(start, start + 4)).size).toBe(1);
  expect(new Set(labels.slice(0, 12)).size).toBe(3);
  expect(labels.slice(12)).toEqual([-1, -1]);
});

test('too few points for two clusters: all noise, and no clusters', () => {
  expect(hdbscan(group(0), { minClusterSize: 3 })).toEqual([-1, -1, -1, -1]);
  expect(clustersWithOutliers(group(0), { minClusterSize: 3 })).toEqual([]);
});

test('a noise point becomes an outlier of the cluster whose centre is nearest, the nearest outlier first', () => {
  const found = clustersWithOutliers(points, { minClusterSize: 3 });
  expect(found).toHaveLength(3);
  const first = found.find((c) => c.central.includes(0))!;
  expect(first.central).toEqual([0, 1, 2, 3]);
  expect(first.outliers).toEqual([13, 12]); // -30 is nearer than -40
  // Nobody is left over.
  expect(found.flatMap((c) => [...c.central, ...c.outliers]).sort((a, b) => a - b)).toEqual(points.map((_, i) => i));
});

test('clusters that split from one have numbers next to each other', () => {
  // Two pairs of tight groups: each pair is itself a looser group.
  const nested = [...group(0), ...group(1), ...group(50), ...group(51)];
  const labels = hdbscan(nested, { minClusterSize: 3, choose: 'smallest' });
  expect(new Set(labels).size).toBe(4);
  expect(Math.abs(labels[0]! - labels[4]!)).toBe(1);
  expect(Math.abs(labels[8]! - labels[12]!)).toBe(1);
});

test('identical points do not break it', () => {
  const same = [...Array.from({ length: 4 }, () => [1, 1]), ...Array.from({ length: 4 }, () => [9, 9])];
  expect(new Set(hdbscan(same, { minClusterSize: 3 })).size).toBe(2);
});
