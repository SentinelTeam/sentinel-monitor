// Blocks of similar storylines within a desk of a weekly, so that a reader goes through one subject at a time and not through the
// desk in order of severity, where the subjects are shuffled. It is what eye-of-sauron's client did with a week's articles: a vector
// per text, HDBSCAN over them, and what is left over put with the nearest cluster.
//
// A storyline's vector is the mean of the vectors of the items behind it (item_embeddings, written by the novelty worker), so
// nothing is embedded here. Pure: the vectors are read in store.ts.
import { clustersWithOutliers, type ClusterOptions } from '../lib/hdbscan';

// 3 is eye-of-sauron's minimum cluster size. The other two were chosen on the Military desk of a real week (362 storylines): with
// the method's defaults half of the desk was one block; these gave 27 blocks of 13 storylines on average.
export const WEEKLY_CLUSTERING: ClusterOptions = { minClusterSize: 3, minSamples: 2, choose: 'smallest' };

// The blocks of one desk, as lists of storyline ids. Blocks that split from one bigger group are next to each other. In a block:
// the storylines the method put together, the most severe first, then the ones that only sit nearest to it, the nearest first.
// A storyline without a vector is in no block. No blocks when the desk is too small or nothing in it sits together.
export function deskBlocks(
  storylines: { id: string; severity?: number }[],
  vectors: Map<string, number[]>,
): string[][] {
  const lines = storylines.filter((l) => vectors.has(l.id));
  const found = clustersWithOutliers(
    lines.map((l) => vectors.get(l.id)!),
    WEEKLY_CLUSTERING,
  );
  return found.map(({ central, outliers }) =>
    [...[...central].sort((a, b) => (lines[b]!.severity ?? 0) - (lines[a]!.severity ?? 0) || a - b), ...outliers].map(
      (i) => lines[i]!.id,
    ),
  );
}
