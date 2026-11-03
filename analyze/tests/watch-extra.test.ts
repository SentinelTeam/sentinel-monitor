import { describe, expect, it } from 'vitest';
import {
  extraOn,
  lastDueSlot,
  reportProblems,
  skipped,
  sourceProblems,
  workerProblems,
  SOURCES,
  type LastBySource,
  type ReportTimes,
  type WorkerFacts,
} from '../lib/watch-extra';

const at = (s: string) => new Date(`${s}Z`);
const ago = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe('the switch', () => {
  it('is off unless WATCH_EXTRA is exactly "on"', () => {
    expect(extraOn({})).toBe(false);
    expect(extraOn({ WATCH_EXTRA: 'off' })).toBe(false);
    expect(extraOn({ WATCH_EXTRA: 'true' })).toBe(false);
    expect(extraOn({ WATCH_EXTRA: 'on' })).toBe(true);
  });
  it('reads the list of checks to leave out, ignoring spaces and empty entries', () => {
    expect([...skipped({ WATCH_EXTRA_SKIP: ' chan, weekly ,,' })]).toEqual(['chan', 'weekly']);
    expect(skipped({}).size).toBe(0);
  });
});

describe('sourceProblems', () => {
  const now = at('2026-11-02T12:00:00');
  const fresh = Object.fromEntries(SOURCES.map((s) => [s.name, ago(now, 5)])) as LastBySource;

  it('says nothing when every source is within its time', () => {
    expect(sourceProblems(fresh, now)).toEqual([]);
  });

  it('names the one source that is stale, with how long and how long was expected, and no other', () => {
    const p = sourceProblems({ ...fresh, gdelt: ago(now, 300) }, now);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ key: 'source:gdelt', fixed: 'gdelt is collecting again' });
    expect(p[0]!.text).toBe('Source stale: gdelt stored its last row 5.0 h ago (expected within 3.0 h)');
  });

  it('a source with nothing in the window is silent, and the exact limit is still fine', () => {
    const p = sourceProblems({ ...fresh, chan: null }, now);
    expect(p.map((x) => x.key)).toEqual(['source:chan']);
    expect(p[0]!.text).toMatch(/stored nothing/);
    expect(sourceProblems({ ...fresh, rss: ago(now, 120) }, now)).toEqual([]);
    expect(sourceProblems({ ...fresh, rss: ago(now, 121) }, now)).toHaveLength(1);
  });

  it('leaves out the sources named to skip', () => {
    const all = Object.fromEntries(SOURCES.map((s) => [s.name, null])) as LastBySource;
    const p = sourceProblems(all, now, new Set(['chan', 'hn']));
    expect(p.map((x) => x.key)).not.toContain('source:chan');
    expect(p.map((x) => x.key)).not.toContain('source:hn');
    expect(p).toHaveLength(SOURCES.length - 2);
  });
});

describe('lastDueSlot', () => {
  // The daily report is due at 06:00 UTC, plus 180 minutes of grace: nothing is missing before 09:00.
  it('daily: yesterday’s slot until the grace has passed, then today’s', () => {
    expect(lastDueSlot(at('2026-11-02T07:00:00'), 6, 180)).toEqual(at('2026-11-01T06:00:00'));
    expect(lastDueSlot(at('2026-11-02T08:59:00'), 6, 180)).toEqual(at('2026-11-01T06:00:00'));
    expect(lastDueSlot(at('2026-11-02T09:00:00'), 6, 180)).toEqual(at('2026-11-02T06:00:00'));
    expect(lastDueSlot(at('2026-11-02T23:00:00'), 6, 180)).toEqual(at('2026-11-02T06:00:00'));
  });

  // The weekly one: Fridays (5) at 23:00 UTC, 240 minutes of grace. 2026-11-06 is a Friday.
  it('weekly: the Friday before, until 4 hours after this Friday’s slot', () => {
    expect(at('2026-11-06T00:00:00').getUTCDay()).toBe(5);
    expect(lastDueSlot(at('2026-11-02T12:00:00'), 23, 240, 5)).toEqual(at('2026-10-30T23:00:00'));
    expect(lastDueSlot(at('2026-11-06T23:30:00'), 23, 240, 5)).toEqual(at('2026-10-30T23:00:00'));
    expect(lastDueSlot(at('2026-11-07T02:59:00'), 23, 240, 5)).toEqual(at('2026-10-30T23:00:00'));
    expect(lastDueSlot(at('2026-11-07T03:00:00'), 23, 240, 5)).toEqual(at('2026-11-06T23:00:00'));
    expect(lastDueSlot(at('2026-11-12T12:00:00'), 23, 240, 5)).toEqual(at('2026-11-06T23:00:00'));
  });

  it('crosses a month and a year end', () => {
    expect(lastDueSlot(at('2027-01-01T05:00:00'), 6, 180)).toEqual(at('2026-12-31T06:00:00'));
  });
});

describe('reportProblems', () => {
  const noReports: ReportTimes = { daily: null, weekly: { '': null, ai: null } };

  it('the daily report: nothing before the grace is over, missing after it, fine once one was made since the slot', () => {
    expect(
      reportProblems({ ...noReports, daily: at('2026-11-01T08:10:00') }, at('2026-11-02T08:30:00')).map((p) => p.key),
    ).not.toContain('report:daily');
    const missing = reportProblems({ ...noReports, daily: at('2026-11-01T08:10:00') }, at('2026-11-02T09:00:00'));
    expect(missing.find((p) => p.key === 'report:daily')?.text).toBe(
      'The daily report is missing: it runs after 06:00 UTC and was due by 2026-11-02 09:00 UTC; the last one was made 2026-11-01 08:10 UTC',
    );
    const ok = reportProblems({ ...noReports, daily: at('2026-11-02T08:09:00') }, at('2026-11-02T09:00:00'));
    expect(ok.map((p) => p.key)).not.toContain('report:daily');
  });

  it('the daily report that was never made says so', () => {
    const p = reportProblems(noReports, at('2026-11-02T12:00:00')).find((x) => x.key === 'report:daily');
    expect(p?.text).toMatch(/the last one was made never$/);
  });

  it('the weekly reports are checked one by one: the general one made, the AI one not', () => {
    const now = at('2026-11-07T03:00:00'); // the Friday slot has ended its grace
    const p = reportProblems(
      { daily: at('2026-11-07T08:00:00'), weekly: { '': at('2026-11-06T23:20:00'), ai: at('2026-10-30T23:40:00') } },
      now,
    );
    expect(p.map((x) => x.key)).toEqual(['report:weekly:ai']);
    expect(p[0]!.fixed).toBe('The weekly report on ai is made');
  });

  it('a weekly made before this Friday’s slot does not count for it, but nothing is missing until the grace is over', () => {
    const weekly = { '': at('2026-10-30T23:20:00') };
    expect(reportProblems({ daily: at('2026-11-06T08:00:00'), weekly }, at('2026-11-06T23:30:00'))).toEqual([]);
    const p = reportProblems({ daily: at('2026-11-07T08:00:00'), weekly }, at('2026-11-07T03:00:00'));
    expect(p.map((x) => x.key)).toEqual(['report:weekly:general']);
  });

  it('leaves out daily or weekly when told', () => {
    const now = at('2026-11-12T12:00:00');
    expect(reportProblems(noReports, now, new Set(['daily', 'weekly']))).toEqual([]);
    expect(reportProblems(noReports, now, new Set(['weekly'])).map((p) => p.key)).toEqual(['report:daily']);
  });
});

describe('workerProblems', () => {
  const now = at('2026-11-02T12:00:00');
  const none: WorkerFacts = { shadow: null, novelty: null, signals: null };
  const opts = { overCap: false, shadowPerDay: 100_000 };

  it('says nothing about a worker that is off (its facts are null)', () => {
    expect(workerProblems(none, now, opts)).toEqual([]);
  });

  it('shadow: stopped when 50 comments have waited and no score came in 90 minutes, not before, not with fewer', () => {
    const f = (waiting: number, minutes: number | null, day = 5000): WorkerFacts => ({
      ...none,
      shadow: { waiting, newestScore: minutes === null ? null : ago(now, minutes), scoredLastDay: day },
    });
    expect(workerProblems(f(50, 120), now, opts).map((p) => p.key)).toEqual(['worker:shadow']);
    expect(workerProblems(f(50, 120), now, opts)[0]!.text).toMatch(/50\+ judged comments .* 2\.0 h ago .*Modal/);
    expect(workerProblems(f(50, 30), now, opts)).toEqual([]); // scoring lately: it is only behind
    expect(workerProblems(f(49, 600), now, opts)).toEqual([]); // little waiting
    expect(workerProblems(f(80, null), now, opts)[0]!.text).toMatch(/none was scored in the last day/);
  });

  it('shadow: its own daily limit is the reason, not a fault, and the daily cap of money does not matter to it', () => {
    const f: WorkerFacts = { ...none, shadow: { waiting: 500, newestScore: ago(now, 600), scoredLastDay: 100_000 } };
    expect(workerProblems(f, now, opts)).toEqual([]);
    const g: WorkerFacts = { ...none, shadow: { waiting: 500, newestScore: ago(now, 600), scoredLastDay: 10 } };
    expect(workerProblems(g, now, { ...opts, overCap: true }).map((p) => p.key)).toEqual(['worker:shadow']);
  });

  it('novelty: stopped when 20 kept items have waited over 6 h and no vector came in 6 h; quiet when the daily cap is the reason', () => {
    const f = (waiting: number, minutes: number | null): WorkerFacts => ({
      ...none,
      novelty: { waiting, newestVector: minutes === null ? null : ago(now, minutes) },
    });
    expect(workerProblems(f(20, 400), now, opts).map((p) => p.key)).toEqual(['worker:novelty']);
    expect(workerProblems(f(20, 400), now, { ...opts, overCap: true })).toEqual([]);
    expect(workerProblems(f(20, 100), now, opts)).toEqual([]);
    expect(workerProblems(f(19, 4000), now, opts)).toEqual([]);
    expect(workerProblems(f(30, null), now, opts)[0]!.text).toMatch(/none was embedded in 3 days/);
  });

  it('signals: the countries job is missing once its hour plus 150 minutes has passed with no run since', () => {
    const f = (lastRun: Date | null): WorkerFacts => ({ ...none, signals: { lastRun } });
    // due at 06:00 UTC, grace until 08:30
    expect(workerProblems(f(at('2026-11-01T06:40:00')), at('2026-11-02T08:29:00'), opts)).toEqual([]);
    const missing = workerProblems(f(at('2026-11-01T06:40:00')), at('2026-11-02T08:30:00'), opts);
    expect(missing.map((p) => p.key)).toEqual(['worker:signals']);
    expect(missing[0]!.text).toBe(
      'The countries job (early signals) has not run: it runs after 06:00 UTC and was due by 2026-11-02 08:30 UTC; the last run was 2026-11-01 06:40 UTC',
    );
    expect(workerProblems(f(at('2026-11-02T06:35:00')), at('2026-11-02T09:00:00'), opts)).toEqual([]);
    expect(workerProblems(f(null), at('2026-11-02T09:00:00'), opts)[0]!.text).toMatch(/the last run was never$/);
    expect(workerProblems(f(null), at('2026-11-02T09:00:00'), { ...opts, overCap: true })).toEqual([]);
  });

  it('leaves out the workers named to skip', () => {
    const f: WorkerFacts = {
      shadow: { waiting: 500, newestScore: null, scoredLastDay: 0 },
      novelty: { waiting: 500, newestVector: null },
      signals: { lastRun: null },
    };
    expect(workerProblems(f, now, opts)).toHaveLength(3);
    expect(workerProblems(f, now, { ...opts, skip: new Set(['shadow', 'signals']) }).map((p) => p.key)).toEqual([
      'worker:novelty',
    ]);
  });
});
