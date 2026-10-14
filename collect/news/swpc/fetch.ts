// Download alerts.json.
import { SWPC_CONFIG } from './config';
import type { SwpcAlert } from './types';

// Throws on a bad status or an answer that is not a list.
export async function fetchAlerts(): Promise<SwpcAlert[]> {
  const res = await fetch(SWPC_CONFIG.alertsUrl, {
    headers: { 'User-Agent': SWPC_CONFIG.userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`SWPC alerts: HTTP ${res.status}`);
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error('SWPC alerts: the answer is not a list');
  return body as SwpcAlert[];
}
