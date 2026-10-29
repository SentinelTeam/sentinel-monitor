// GET /analysis-settings: administrators only, and in the shape of the contract.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { Authenticate } from './auth/access';
import { AnalysisSettings } from './contract';
import { mockSource } from './mock/source';

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  return who === 'admin' || who === 'analyst' || who === 'reader'
    ? { email: `${who}@example.org`, name: who, role: who }
    : null;
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, { authenticate, spend: async () => ({ stage1: { today: 1.5, week: 12 } }) }).listen(
    0,
    '127.0.0.1',
  );
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const get = (who?: string) => fetch(`${base}/analysis-settings`, { headers: who ? { 'x-test-user': who } : {} });

describe('GET /analysis-settings', () => {
  it('gives an administrator the sections, in the contract', async () => {
    const res = await get('admin');
    expect(res.status).toBe(200);
    const body = AnalysisSettings.parse(await res.json());
    expect(body.sections.map((s) => s.title)).toEqual([
      'Models',
      'Thresholds',
      'Schedule',
      'Speed and limits',
      'Switches',
    ]);
    for (const s of body.sections.flatMap((x) => x.settings)) {
      expect(s.value).not.toBe('');
      expect(s.info).not.toBe('');
    }
  });

  it('shows the numbers the analysis uses', async () => {
    const body = AnalysisSettings.parse(await (await get('admin')).json());
    const all = body.sections.flatMap((s) => s.settings);
    expect(all.find((s) => s.label === 'Stage 1 passes at')?.value).toBe('5 or more');
    expect(all.find((s) => s.label === 'Weekly report runs')?.value).toBe('Friday after 23:00 UTC');
    expect(all.find((s) => s.label === 'Oldest comment')?.value).toBe('24 hours');
    expect(all.find((s) => s.label === 'Short comments skipped')?.value).toBe(
      'under 100 characters, when their post was rejected',
    );
  });

  it('puts the spend of a stage on its model, and none on a setting that makes no calls', async () => {
    const body = AnalysisSettings.parse(await (await get('admin')).json());
    const all = body.sections.flatMap((s) => s.settings);
    expect(all.find((s) => s.label === 'Stage 1: every item')?.spend).toEqual({ today: 1.5, week: 12 });
    expect(all.find((s) => s.label === 'Stage 2: the full text')?.spend).toEqual({ today: 0, week: 0 }); // no row: nothing spent
    expect(all.find((s) => s.label === 'Stage 1 passes at')?.spend).toBeNull();
    expect(all.find((s) => s.label === 'Places on the map')?.spend).toBeNull(); // the switch; the model's row is "Places"
  });

  it('refuses everyone else', async () => {
    expect((await get('analyst')).status).toBe(403);
    expect((await get('reader')).status).toBe(403);
    expect((await get()).status).toBe(401);
  });
});
