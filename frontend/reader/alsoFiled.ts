// A point sits in one desk of the daily report: the biggest of its items' scopes that day, so an AI item that is also about the US
// is filed under USA and the AI desk misses it. This shows such a point in the topic's section too ("full in both"): the same point,
// written once, with a tag on each copy saying where else it is. It is worked out when the page is read, from the scopes the report
// already stores for each item, so it works on reports made before it existed and costs no model call.

// Topics whose section also shows the points filed under other desks. Only AI so far; add one here to give another topic the same.
export const ALSO_FILED: { scope: string; desk: string; label: string }[] = [{ scope: 'ai', desk: 'ai', label: 'AI' }];

type PointIn = { id: string; items: string[] };
type SectionIn<P> = { desk: string; label: string; points: P[] };
type Items = Record<string, { scopes: string[] } | undefined>;

// One point as shown: `home` is set on the copy in a topic section (the desk it was filed under), `alsoIn` on the original (the topic
// sections it is also shown in).
export type Shown<P> = { point: P; home?: string; alsoIn: string[] };

export function fileInBoth<P extends PointIn>(sections: SectionIn<P>[], items: Items): SectionIn<Shown<P>>[] {
  const out: SectionIn<Shown<P>>[] = sections.map((s) => ({
    ...s,
    points: s.points.map((point) => ({ point, alsoIn: [] })),
  }));
  for (const topic of ALSO_FILED) {
    const copies: Shown<P>[] = [];
    for (const s of out) {
      if (s.desk === topic.desk) continue;
      for (const shown of s.points) {
        if (shown.point.items.some((id) => items[id]?.scopes.includes(topic.scope))) {
          shown.alsoIn.push(topic.label);
          copies.push({ point: shown.point, home: s.label, alsoIn: [] });
        }
      }
    }
    if (copies.length === 0) continue;
    const target = out.find((s) => s.desk === topic.desk);
    if (target) target.points.push(...copies);
    else out.push({ desk: topic.desk, label: topic.label, points: copies }); // no point was filed under it today: the section is only copies
  }
  return out;
}
