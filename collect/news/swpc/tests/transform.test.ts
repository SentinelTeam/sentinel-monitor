import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isRecent, parseAlert, toArticle } from '../transform';
import type { SwpcAlert } from '../types';

// Nine real alerts from https://services.swpc.noaa.gov/products/alerts.json on 2026-10-14, unchanged: a warning, an extended
// warning, a watch and its cancellation, a corrected alert, a summary, a geomagnetic alert with a NOAA scale, and the
// same continued alert (serial 3752) issued on three days.
const alerts = JSON.parse(readFileSync(new URL('./alerts.json', import.meta.url), 'utf8')) as SwpcAlert[];
const parsed = alerts.map((a) => parseAlert(a)!);
const now = new Date('2026-10-14T04:00:00Z');
const by = (pred: (a: (typeof parsed)[number]) => boolean) => parsed.find(pred)!;

describe('parseAlert', () => {
  it('reads every sample alert', () => {
    expect(parsed).toHaveLength(9);
    expect(parsed.every((p) => p !== null)).toBe(true);
  });

  it('reads the code, the serial number, the headline, the kind and the issue time', () => {
    const k = by((a) => a.code === 'ALTK05');
    expect(k).toMatchObject({ serial: '2057', headline: 'ALERT: Geomagnetic K-index of 5', kind: 'alert' });
    expect(k.issued.toISOString()).toBe('2026-10-10T21:45:58.723Z'); // the file's time, with seconds; the message says 2145
  });

  it('takes the issue time from the file, which gives it with seconds and no time zone: UTC', () => {
    expect(by((a) => a.serial === '5435').issued.toISOString()).toBe('2026-10-13T20:58:58.750Z');
  });

  it('tells the kinds of message apart', () => {
    const kinds = new Set(parsed.map((p) => p.kind));
    expect(kinds).toEqual(
      new Set(['extended warning', 'watch', 'cancel watch', 'alert', 'summary', 'continued alert']),
    );
  });

  it('keeps the message from the headline on, without the lines before it and the scale note', () => {
    const k = by((a) => a.code === 'ALTK05');
    expect(k.text.startsWith('ALERT: Geomagnetic K-index of 5\n')).toBe(true);
    expect(k.text).toContain('Threshold Reached: 2026 Oct 10 2145 UTC');
    expect(k.text).toContain('Potential Impacts:');
    expect(k.text).not.toMatch(/Serial Number|Message Code|\r|noaa-scales-explanation/);
    expect(k.text).not.toMatch(/[ \t]$/m); // no trailing spaces
  });

  it('is null for a message that is not an alert', () => {
    expect(parseAlert({ product_id: 'X', issue_datetime: '2026-10-13 20:58:58.750', message: 'hello' })).toBeNull();
    expect(parseAlert({ product_id: 'X', issue_datetime: 'not a date', message: alerts[0]!.message })).toBeNull();
  });
});

describe('toArticle', () => {
  const rows = parsed.map((p) => toArticle(p, now));

  it('builds the row: the headline as the title, a first line saying which message it is', () => {
    const row = toArticle(
      by((a) => a.code === 'ALTK05'),
      now,
    );
    expect(row).toMatchObject({
      origin: 'swpc',
      title: 'ALERT: Geomagnetic K-index of 5',
      url: 'https://www.spaceweather.gov/products/alerts-watches-and-warnings',
      lang: 'en',
      textStatus: 'kept',
      feedTags: ['swpc', 'noaa', 'space-weather', 'us-gov', 'alert'],
    });
    expect(
      row.body!.startsWith(
        'NOAA SWPC message ALTK05, serial 2057, issued 2026-10-10 21:45 UTC\n\nALERT: Geomagnetic K-index of 5',
      ),
    ).toBe(true);
    expect(row.publishedAt.toISOString()).toBe('2026-10-10T21:45:58.723Z');
  });

  it('gives each issue of a continued alert its own row, though they share the serial number', () => {
    const same = parsed.filter((p) => p.serial === '3752');
    expect(same).toHaveLength(3);
    expect(new Set(same.map((p) => toArticle(p, now).externalId)).size).toBe(3);
  });

  it('gives every sample alert a distinct id', () => {
    expect(new Set(rows.map((r) => r.externalId)).size).toBe(rows.length);
  });

  it('is the same row, with the same id, each time it is read', () => {
    expect(toArticle(parsed[0]!, now).externalId).toBe(
      toArticle(parsed[0]!, new Date('2026-10-15T00:00:00Z')).externalId,
    );
  });

  it('uses the fetch time for an alert dated in the future', () => {
    const early = new Date('2026-10-13T10:00:00Z');
    expect(
      toArticle(
        by((a) => a.serial === '5435'),
        early,
      ).publishedAt,
    ).toEqual(early);
  });
});

describe('isRecent', () => {
  it('keeps the alerts of the last 7 days', () => {
    expect(
      isRecent(
        by((a) => a.serial === '5435'),
        now,
      ),
    ).toBe(true);
    expect(
      isRecent(
        by((a) => a.serial === '5435'),
        new Date('2026-10-25T00:00:00Z'),
      ),
    ).toBe(false);
  });
});
