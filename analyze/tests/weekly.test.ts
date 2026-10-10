import { describe, expect, it } from 'vitest';
import { cleanStorylines, weekEndingOn, weeklyWindow } from '../steps/weekly';

describe('weeklyWindow', () => {
  it('is the week ending on the last Friday at 23:00 UTC', () => {
    expect(weeklyWindow(new Date('2026-10-09T23:00:00Z')).weekEnd).toBe('2026-10-09'); // exactly the hour
    expect(weeklyWindow(new Date('2026-10-10T08:00:00Z')).weekEnd).toBe('2026-10-09'); // Saturday morning: still that week
    expect(weeklyWindow(new Date('2026-10-09T22:59:00Z')).weekEnd).toBe('2026-10-02'); // Friday before the hour: last week's
  });
  it('covers seven dates, the last being the Friday', () => {
    const w = weekEndingOn('2026-10-09');
    expect(w.dates).toEqual(['2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']);
  });
});

describe('cleanStorylines', () => {
  const p = (n: number) => ({ ref: `w${n}`, digestId: 1, date: '2026-10-07', desk: 'military', label: 'Military', pointId: `military.${n}`, headline: `Point ${n}`, text: `Text ${n}` });
  const chunk = [p(1), p(2), p(3)];
  it('keeps what refers to points it was given, each point once', () => {
    const out = cleanStorylines({ storylines: [{ headline: 'A', text: 'a', points: ['w1', 'w2', 'w9'] }, { headline: 'B', text: 'b', points: ['w2'] }] }, chunk);
    expect(out.map((s) => s.points.map((x) => x.ref))).toEqual([['w1', 'w2'], ['w3']]); // w9 unknown, w2 not twice, w3 left out → its own storyline
    expect(out[1]!.headline).toBe('Point 3');
  });
  it('drops a storyline with no text', () => {
    const out = cleanStorylines({ storylines: [{ headline: 'A', text: ' ', points: ['w1'] }] }, [p(1)]);
    expect(out).toEqual([{ headline: 'Point 1', text: 'Text 1', points: [p(1)] }]);
  });
});
