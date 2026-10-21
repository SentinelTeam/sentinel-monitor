import AdmZip from 'adm-zip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileStamps, fileUrl, stampOf } from '../backfill';
import { downloadGkg, GkgNotFound } from '../fetch';

describe('fileStamps', () => {
  it('is 96 files for a day, on the quarter hours, oldest first', () => {
    const s = fileStamps(new Date('2026-10-06T00:00:00Z'), new Date('2026-10-07T00:00:00Z'));
    expect(s).toHaveLength(96);
    expect(s[0]).toBe('20261006000000');
    expect(s[1]).toBe('20261006001500');
    expect(s[95]).toBe('20261006234500');
  });
  it('does not include the end, and starts at the next quarter hour when the start is between two', () => {
    expect(fileStamps(new Date('2026-10-06T16:20:00Z'), new Date('2026-10-06T17:00:00Z'))).toEqual([
      '20261006163000',
      '20261006164500',
    ]);
  });
  it('is 672 files for 7 days, and crosses a month end', () => {
    expect(fileStamps(new Date('2026-10-03T00:00:00Z'), new Date('2026-10-10T00:00:00Z'))).toHaveLength(672);
    expect(fileStamps(new Date('2026-09-30T23:30:00Z'), new Date('2026-10-01T00:30:00Z'))).toEqual([
      '20260930233000',
      '20260930234500',
      '20261001000000',
      '20261001001500',
    ]);
  });
  it('is empty when the range is', () => {
    expect(fileStamps(new Date('2026-10-06T00:00:00Z'), new Date('2026-10-06T00:00:00Z'))).toEqual([]);
  });
});

describe('names', () => {
  it('stampOf writes UTC as YYYYMMDDHHMMSS and fileUrl is the listed address (the downloader tries Google first)', () => {
    expect(stampOf(new Date('2026-10-06T16:45:00Z'))).toBe('20261006164500');
    expect(fileUrl('20261006164500')).toBe('http://data.gdeltproject.org/gdeltv2/20261006164500.gkg.csv.zip');
  });
});

describe('downloadGkg: not found versus a real failure', () => {
  const url = fileUrl('20261006164500');
  afterEach(() => vi.unstubAllGlobals());
  const answers = (...statuses: number[]) => {
    const z = new AdmZip();
    z.addFile('f.csv', Buffer.from('text'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const status = statuses.shift()!;
        return status === 200
          ? new Response(new Blob([new Uint8Array(z.toBuffer())]), { status })
          : new Response('', { status });
      }),
    );
  };

  it('every address says 404: the file is not there (GkgNotFound)', async () => {
    answers(404, 404);
    await expect(downloadGkg(url)).rejects.toBeInstanceOf(GkgNotFound);
  });
  it('a 404 and a 500: a real failure, not "not found"', async () => {
    answers(404, 500);
    const error = await downloadGkg(url).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(GkgNotFound);
    expect(error.message).toBe('GKG file: google HTTP 404, gdelt HTTP 500');
  });
});
