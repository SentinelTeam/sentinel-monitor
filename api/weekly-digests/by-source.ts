// A weekly read by source. A weekly is made of storylines, each built from daily points, each with its items: this walks them in the
// page's order and gives each item once, with the storyline it sits in (an item behind two storylines goes to the first). The page
// counts the items of each source with it and the API lists those of one source, so the two agree.
type WeeklyIn<I> = {
  sections: {
    label: string;
    storylines: { id: string; headline: string; points: { digestId: number; pointId: string }[] }[];
  }[];
  points: Record<string, { items: I[] } | undefined>;
};

export type InStoryline<I> = { item: I; storyline: { id: string; headline: string; desk: string } };

export function storylineItems<I extends { key: string }>(weekly: WeeklyIn<I>): InStoryline<I>[] {
  const out: InStoryline<I>[] = [];
  const seen = new Set<string>();
  for (const s of weekly.sections)
    for (const l of s.storylines)
      for (const p of l.points)
        for (const item of weekly.points[`${p.digestId}/${p.pointId}`]?.items ?? []) {
          if (seen.has(item.key)) continue;
          seen.add(item.key);
          out.push({ item, storyline: { id: l.id, headline: l.headline, desk: s.label } });
        }
  return out;
}
