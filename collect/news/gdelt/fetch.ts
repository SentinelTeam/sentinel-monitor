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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchGkg(): Promise<string> {
  const index = await fetch(GDELT_CONFIG.lastUpdateUrl, { signal: AbortSignal.timeout(30_000) });
  if (!index.ok) throw new Error(`lastupdate.txt: HTTP ${index.status}`);
  const url = gkgUrlFrom(await index.text());

  // A file is listed a little before it can be read everywhere; asking at once can get a "not found" that stays cached.
  await sleep(GDELT_CONFIG.waitAfterListingSeconds * 1000);

  const res = await fetch(url.replace(/^http:/, 'https:'), { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`GKG file: HTTP ${res.status}`);
  const entry = new AdmZip(Buffer.from(await res.arrayBuffer())).getEntries()[0];
  if (!entry) throw new Error('GKG zip is empty');
  return entry.getData().toString('utf8');
}
