import AdmZip from 'adm-zip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GDELT_CONFIG } from '../config';
import { candidateUrls, fetchGkg } from '../fetch';

const LISTED = 'http://data.gdeltproject.org/gdeltv2/20261007230000.gkg.csv.zip';
const DIRECT = 'https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/20261007230000.gkg.csv.zip';
const GDELT = 'https://data.gdeltproject.org/gdeltv2/20261007230000.gkg.csv.zip';
const lastUpdate = `1 a http://x/e.zip\n2 b http://x/m.zip\n3 c ${LISTED}\n`;
const zip = () => {
  const z = new AdmZip();
  z.addFile('20261007230000.gkg.csv', Buffer.from('the file text'));
  return z.toBuffer();
};
const answer = (status: number, body: Buffer | string = '') =>
  new Response(typeof body === 'string' ? body : new Blob([new Uint8Array(body)]), { status });

describe('candidateUrls', () => {
  it("tries Google's address for the bucket first, then GDELT's own", () => {
    expect(candidateUrls(LISTED)).toEqual([
      { label: 'google', url: DIRECT },
      { label: 'gdelt', url: GDELT },
    ]);
  });
  it('uses only the address given when it is not on data.gdeltproject.org', () => {
    expect(candidateUrls('http://example.com/a.zip')).toEqual([{ label: 'gdelt', url: 'https://example.com/a.zip' }]);
  });
});

describe('fetchGkg', () => {
  const calls: string[] = [];
  const respond = (...answers: Response[]) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        calls.push(input);
        return input === GDELT_CONFIG.lastUpdateUrl ? answer(200, lastUpdate) : answers.shift()!;
      }),
    );

  beforeEach(() => {
    calls.length = 0;
    vi.spyOn(GDELT_CONFIG, 'waitAfterListingSeconds', 'get').mockReturnValue(0);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('downloads from the Google address and stops there when it works', async () => {
    respond(answer(200, zip()));
    expect(await fetchGkg()).toBe('the file text');
    expect(calls).toEqual([GDELT_CONFIG.lastUpdateUrl, DIRECT]);
  });

  it("falls back to GDELT's own address when the Google one fails", async () => {
    respond(answer(404), answer(200, zip()));
    expect(await fetchGkg()).toBe('the file text');
    expect(calls).toEqual([GDELT_CONFIG.lastUpdateUrl, DIRECT, GDELT]);
  });

  it('says what each address answered when both fail', async () => {
    respond(answer(404), answer(404));
    await expect(fetchGkg()).rejects.toThrow('GKG file: google HTTP 404, gdelt HTTP 404');
  });

  it('does not hide a network error on the first address: it tries the second', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        calls.push(input);
        if (input === GDELT_CONFIG.lastUpdateUrl) return answer(200, lastUpdate);
        if (input === DIRECT) throw new Error('connection reset');
        return answer(200, zip());
      }),
    );
    expect(await fetchGkg()).toBe('the file text');
    expect(calls).toEqual([GDELT_CONFIG.lastUpdateUrl, DIRECT, GDELT]);
  });
});
