// HDBSCAN: groups points that sit close together, without being told how many groups there are, and leaves out the points that sit
// with nobody ("noise"). It is the method eye-of-sauron's client grouped a week's articles with. This is the standard algorithm
// (Campello, Moulavi, Sander 2013), as scikit-learn's HDBSCAN runs it by default: mutual reachability distances, a minimum spanning
// tree, the tree of clusters left after dropping the ones under the minimum size, and the choice of the most stable clusters.
//
// Made for a few hundred points: it keeps every distance between two points in memory. Pure: no network, no database.

const distance = (a: number[], b: number[]): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(sum);
};

export interface ClusterOptions {
  minClusterSize: number; // the smallest group that counts as a cluster (2 or more)
  // How many points, itself counted, a point needs nearby to be in a dense place. The same as minClusterSize when not given;
  // smaller finds more and smaller clusters and leaves less noise.
  minSamples?: number;
  // Which clusters to keep where a cluster holds smaller ones: 'stable' (the default of the method) keeps whichever lasts longer,
  // and tends to a few big clusters; 'smallest' always keeps the smaller ones, for many tight clusters.
  choose?: 'stable' | 'smallest';
}

// The label of each point: the number of its cluster (0, 1, 2…), or -1 for noise. Two clusters that split from one have numbers next
// to each other. With fewer points than twice the minimum size there can be no two clusters, and all are noise.
export function hdbscan(points: number[][], options: ClusterOptions): number[] {
  const n = points.length;
  const m = Math.max(2, options.minClusterSize);
  const samples = Math.min(n, Math.max(1, options.minSamples ?? m));
  const choose = options.choose ?? 'stable';
  const labels = new Array<number>(n).fill(-1);
  if (n < 2 * m) return labels;

  // The distance between every two points.
  const dist = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) dist[i * n + j] = dist[j * n + i] = distance(points[i]!, points[j]!);

  // A point's core distance: how far its `samples`-th nearest point is, itself counted. Small in a dense place.
  const core = new Float64Array(n);
  for (let i = 0; i < n; i++)
    core[i] = Array.from(dist.subarray(i * n, (i + 1) * n)).sort((a, b) => a - b)[samples - 1]!;
  // Mutual reachability: two points are only as close as the sparser of their two places allows.
  const reach = (i: number, j: number) => Math.max(core[i]!, core[j]!, dist[i * n + j]!);

  // The minimum spanning tree over those distances (Prim's algorithm).
  const edges: { a: number; b: number; d: number }[] = [];
  const inTree = new Uint8Array(n);
  const best = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n);
  let last = 0;
  inTree[0] = 1;
  for (let added = 1; added < n; added++) {
    let next = -1;
    for (let j = 0; j < n; j++) {
      if (inTree[j]) continue;
      const d = reach(last, j);
      if (d < best[j]!) {
        best[j] = d;
        from[j] = last;
      }
      if (next < 0 || best[j]! < best[next]!) next = j;
    }
    inTree[next] = 1;
    edges.push({ a: from[next]!, b: next, d: best[next]! });
    last = next;
  }
  edges.sort((x, y) => x.d - y.d);

  // The tree of merges, from the closest pair up: nodes 0…n-1 are the points, each later node joins two earlier ones.
  const left = new Int32Array(2 * n - 1);
  const right = new Int32Array(2 * n - 1);
  const at = new Float64Array(2 * n - 1); // the distance at which the node's two halves join
  const size = new Int32Array(2 * n - 1).fill(1);
  const top = Int32Array.from({ length: 2 * n - 1 }, (_, i) => i); // union-find: the node a point is under now
  const find = (x: number): number => {
    while (top[x] !== x) x = top[x] = top[top[x]!]!;
    return x;
  };
  edges.forEach((e, i) => {
    const node = n + i;
    const a = find(e.a);
    const b = find(e.b);
    left[node] = a;
    right[node] = b;
    at[node] = e.d;
    size[node] = size[a]! + size[b]!;
    top[a] = top[b] = node;
  });
  const leaves = (node: number): number[] => {
    const out: number[] = [];
    const todo = [node];
    while (todo.length) {
      const x = todo.pop()!;
      if (x < n) out.push(x);
      else todo.push(left[x]!, right[x]!);
    }
    return out;
  };

  // The same tree read from the top down, keeping only clusters of at least m points. A cluster lives from the density at which it
  // appears (`birth`) until it splits into two clusters; points that drop off alone or in a group under m leave it and it goes on.
  // Density is 1 / distance. Stability: how long its points stayed in it, summed.
  interface Cluster {
    birth: number;
    stability: number;
    points: number[]; // the points that left it without forming a cluster
    children: number[];
  }
  const clusters: Cluster[] = [{ birth: 0, stability: 0, points: [], children: [] }];
  const todo: [number, number][] = [[2 * n - 2, 0]];
  while (todo.length) {
    const [start, id] = todo.pop()!;
    const c = clusters[id]!;
    let node = start;
    for (;;) {
      const density = 1 / Math.max(at[node]!, 1e-9);
      const a = left[node]!;
      const b = right[node]!;
      const bigA = size[a]! >= m;
      const bigB = size[b]! >= m;
      if (bigA && bigB) {
        c.stability += size[node]! * (density - c.birth);
        for (const half of [a, b]) {
          c.children.push(clusters.length);
          todo.push([half, clusters.length]);
          clusters.push({ birth: density, stability: 0, points: [], children: [] });
        }
        break;
      }
      const gone = bigA ? [b] : bigB ? [a] : [a, b];
      for (const g of gone) {
        c.stability += size[g]! * (density - c.birth);
        c.points.push(...leaves(g));
      }
      if (!bigA && !bigB) break;
      node = bigA ? a : b;
    }
  }

  // Which clusters to keep: a cluster, or the clusters inside it, whichever is more stable. Children come after their parent in
  // the list, so going backwards sees them first. The root (everything in one cluster) is never kept.
  const kept = new Uint8Array(clusters.length);
  const worth = new Float64Array(clusters.length);
  const drop = (id: number) => {
    for (const child of clusters[id]!.children) {
      kept[child] = 0;
      drop(child);
    }
  };
  for (let id = clusters.length - 1; id >= 1; id--) {
    const c = clusters[id]!;
    const inside = c.children.reduce((sum, child) => sum + worth[child]!, 0);
    if (c.children.length && (choose === 'smallest' || inside > c.stability)) worth[id] = inside;
    else {
      worth[id] = c.stability;
      kept[id] = 1;
      drop(id);
    }
  }
  // Numbered by walking the tree, so that two clusters that split from one have numbers next to each other.
  let label = 0;
  const give = (id: number, to: number) => {
    for (const p of clusters[id]!.points) labels[p] = to;
    for (const child of clusters[id]!.children) give(child, to);
  };
  const walk = (id: number) => {
    if (kept[id]) give(id, label++);
    else for (const child of clusters[id]!.children) walk(child);
  };
  walk(0);
  return labels;
}

// Clusters with nobody left over, as eye-of-sauron's client showed them: each cluster's own points (`central`), then the noise points
// that sit nearer its centre than any other cluster's (`outliers`, the nearest first). No clusters when the method finds none.
export function clustersWithOutliers(
  points: number[][],
  options: ClusterOptions,
): { central: number[]; outliers: number[] }[] {
  const labels = hdbscan(points, options);
  const found: { central: number[]; outliers: number[] }[] = [];
  labels.forEach((l, i) => {
    if (l < 0) return;
    (found[l] ??= { central: [], outliers: [] }).central.push(i);
  });
  if (!found.length) return [];
  const centres = found.map(({ central }) => {
    const sum = new Array<number>(points[0]!.length).fill(0);
    for (const i of central) for (let k = 0; k < sum.length; k++) sum[k]! += points[i]![k]!;
    return sum.map((x) => x / central.length);
  });
  const far = new Map<number, number>(); // an outlier's distance to the centre it went to
  labels.forEach((l, i) => {
    if (l >= 0) return;
    let nearest = 0;
    let least = Infinity;
    centres.forEach((centre, c) => {
      const d = distance(points[i]!, centre);
      if (d < least) [nearest, least] = [c, d];
    });
    found[nearest]!.outliers.push(i);
    far.set(i, least);
  });
  for (const f of found) f.outliers.sort((a, b) => far.get(a)! - far.get(b)!);
  return found;
}
