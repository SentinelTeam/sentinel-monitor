// Download the newest GKG file and return its text.
import AdmZip from 'adm-zip';
import { GDELT_CONFIG } from './config';

// lastupdate.txt has three lines (export, mentions, gkg), each "<size> <md5> <url>".
export function gkgUrlFrom(lastUpdate: string): string {
  const lines = lastUpdate.trim().split('\n');
  const url = lines[2]?.trim().split(' ')[2];
  if (!url) throw new Error('lastupdate.txt: no GKG line');
  return url;
}

// Where to download the file from, in order of preference.
//
// 1. Google's address for GDELT's bucket. GDELT's own address answers "not found" with `cache-control: public, max-age=3600`,
//    so a request made just before a file can be read (anyone's, not only ours) is remembered as a 404 for an hour by the
//    cache in that region. Through storage.googleapis.com a missing file is not cached (`private, max-age=0`).
//    Seen on 2026-10-07: from our server this address gave 200 for files that were 404 on data.gdeltproject.org.
// 2. GDELT's own address, in case the bucket route ever stops working.
export function candidateUrls(url: string): { label: string; url: string }[] {
  const gdelt = url.replace(/^http:/, 'https:');
  const direct = gdelt.replace(/^https:\/\/data\.gdeltproject\.org\//, 'https://storage.googleapis.com/data.gdeltproject.org/');
  return direct === gdelt
    ? [{ label: 'gdelt', url: gdelt }]
    : [
        { label: 'google', url: direct },
        { label: 'gdelt', url: gdelt },
      ];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchGkg(): Promise<string> {
  const index = await fetch(GDELT_CONFIG.lastUpdateUrl, { signal: AbortSignal.timeout(30_000) });
  if (!index.ok) throw new Error(`lastupdate.txt: HTTP ${index.status}`);
  const url = gkgUrlFrom(await index.text());

  // A file is listed a little before it can be read everywhere; asking at once can get a "not found" that stays cached.
  await sleep(GDELT_CONFIG.waitAfterListingSeconds * 1000);

  const failures: string[] = [];
  for (const candidate of candidateUrls(url)) {
    try {
      const res = await fetch(candidate.url, { signal: AbortSignal.timeout(180_000) });
      if (res.ok) {
        if (failures.length > 0) console.log(`GDELT: used the ${candidate.label} address after: ${failures.join(', ')}`);
        const entry = new AdmZip(Buffer.from(await res.arrayBuffer())).getEntries()[0];
        if (!entry) throw new Error('GKG zip is empty');
        return entry.getData().toString('utf8');
      }
      failures.push(`${candidate.label} HTTP ${res.status}`);
    } catch (e) {
      if ((e as Error).message === 'GKG zip is empty') throw e;
      failures.push(`${candidate.label} ${(e as Error).message}`);
    }
  }
  throw new Error(`GKG file: ${failures.join(', ')}`);
}
