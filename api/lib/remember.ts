// Keeps the last few answers that are costly to build and never change once built (a weekly digest and its lookup of daily points),
// so they are built once per process and not once per request. The key must name one version of the thing: when it is made again,
// its key changes and the old answer is simply not asked for any more.
//
// Askers who arrive while an answer is being built wait for that one build. A build that fails is not kept: the next asker tries
// again. With more than `max` answers, the one asked for longest ago is dropped. The answers are shared: do not change them.
export function remember<V>(max: number) {
  const kept = new Map<string, Promise<V>>();
  return (key: string, build: () => Promise<V>): Promise<V> => {
    const hit = kept.get(key);
    if (hit) {
      kept.delete(key); // asked for again: move it to the newest place
      kept.set(key, hit);
      return hit;
    }
    const made = build();
    kept.set(key, made);
    made.catch(() => {
      if (kept.get(key) === made) kept.delete(key);
    });
    while (kept.size > max) kept.delete(kept.keys().next().value!);
    return made;
  };
}
