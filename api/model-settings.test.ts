// Changing a model over HTTP, with a store that keeps rows in memory, a fixed list of models and hosts, and a login that is a header.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { Authenticate } from './auth/access';
import { AnalysisSettings } from './contract';
import { mockSource } from './mock/source';
import type { SettingsStore, StoredModel } from './model-settings';

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  return who === 'admin' || who === 'analyst' || who === 'reader'
    ? { email: `${who}@example.org`, name: who, role: who }
    : null;
};

let rows: StoredModel[] = [];
const store: SettingsStore = {
  all: async () => rows,
  set: async (key, value, hosts, by) => {
    rows = [
      ...rows.filter((r) => r.key !== key),
      { key, value, hosts, changedBy: by, changedAt: '2026-10-28T15:00:00.000Z' },
    ];
  },
  clear: async (key) => void (rows = rows.filter((r) => r.key !== key)),
};
const model = (id: string) => ({ id, name: id, inputPerMillion: 1, outputPerMillion: 2, contextLength: 1000 });
const host = (name: string) => ({
  name,
  inputPerMillion: 1,
  quantization: 'fp8',
  uptimeDay: 100,
  up: true,
  structured: true,
  suggested: true,
});

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, {
    authenticate,
    settings: store,
    models: async () => [model('acme/new'), model('acme/other')],
    hosts: async (m) => ({ model: m, pin: true, hosts: [host('hosta'), host('hostb')] }),
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => void (rows = []));

const send = (method: string, path: string, who: string | undefined, body?: unknown) =>
  fetch(`${base}${path}`, {
    method,
    headers: { ...(who ? { 'x-test-user': who } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
const put = (key: string, body: unknown, who = 'admin') => send('PUT', `/analysis-settings/models/${key}`, who, body);

describe('PUT /analysis-settings/models/:key', () => {
  it('stores the model and the pin, with who changed it', async () => {
    const res = await put('triage', { model: 'acme/new', hosts: ['hosta'] });
    expect(res.status).toBe(200);
    expect(rows).toEqual([
      {
        key: 'triage',
        value: 'acme/new',
        hosts: ['hosta'],
        changedBy: 'admin@example.org',
        changedAt: expect.any(String),
      },
    ]);
  });

  it('accepts no hosts: null leaves the pin to the defaults, [] pins none', async () => {
    expect((await put('triage', { model: 'acme/new', hosts: null })).status).toBe(200);
    expect(rows[0]?.hosts).toBeNull();
    expect((await put('triage', { model: 'acme/new', hosts: [] })).status).toBe(200);
    expect(rows[0]?.hosts).toEqual([]);
  });

  it('refuses a setting that is not a model, a model that is not offered, and a host the model lacks', async () => {
    expect((await put('stage1Pass', { model: 'acme/new', hosts: null })).status).toBe(404);
    expect((await put('attach', { model: 'acme/new', hosts: null })).status).toBe(404); // the stories design: nothing runs it
    expect((await put('triage', { model: 'acme/gone', hosts: null })).status).toBe(400);
    expect((await put('triage', { model: 'acme/new', hosts: ['hostz'] })).status).toBe(400);
    expect((await put('triage', { model: 'acme/new' })).status).toBe(400);
    expect((await put('triage', { model: 'acme/new', hosts: null, extra: 1 })).status).toBe(400);
    expect(rows).toEqual([]);
  });

  it('refuses everyone but an administrator', async () => {
    expect((await put('triage', { model: 'acme/new', hosts: null }, 'analyst')).status).toBe(403);
    expect((await put('triage', { model: 'acme/new', hosts: null }, 'reader')).status).toBe(403);
    expect(
      (await send('PUT', '/analysis-settings/models/triage', undefined, { model: 'acme/new', hosts: null })).status,
    ).toBe(401);
    expect(rows).toEqual([]);
  });
});

describe('DELETE /analysis-settings/models/:key', () => {
  it('removes the stored choice, only for an administrator', async () => {
    await put('triage', { model: 'acme/new', hosts: null });
    expect((await send('DELETE', '/analysis-settings/models/triage', 'analyst')).status).toBe(403);
    expect(rows).toHaveLength(1);
    expect((await send('DELETE', '/analysis-settings/models/triage', 'admin')).status).toBe(200);
    expect(rows).toEqual([]);
  });
});

describe('GET /models/hosts', () => {
  it('gives the hosts of a model on the list, for an administrator', async () => {
    const res = await send('GET', '/models/hosts?model=acme/new', 'admin');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { hosts: unknown[] }).hosts).toHaveLength(2);
    expect((await send('GET', '/models/hosts?model=acme/gone', 'admin')).status).toBe(400);
    expect((await send('GET', '/models/hosts?model=acme/new', 'analyst')).status).toBe(403);
  });
});

describe('GET /analysis-settings with a stored model', () => {
  it('shows the stored model, its pin and who changed it, and leaves the other rows as they were', async () => {
    await put('triage', { model: 'acme/new', hosts: ['hosta', 'hostb'] });
    const body = AnalysisSettings.parse(await (await send('GET', '/analysis-settings', 'admin')).json());
    const all = body.sections.flatMap((s) => s.settings);
    const stage1 = all.find((s) => s.label === 'Stage 1: every item');
    expect(stage1).toMatchObject({
      value: 'acme/new',
      key: 'triage',
      pin: ['hosta', 'hostb'],
      changed: { by: 'admin@example.org', at: '2026-10-28T15:00:00.000Z' },
    });
    const stage2 = all.find((s) => s.label === 'Stage 2: the full text');
    expect(stage2).toMatchObject({ key: 'review', changed: null });
    expect(all.find((s) => s.label === 'Stage 1 passes at')).toMatchObject({ key: null, pin: null, changed: null });
  });
});
