// The model list: which of OpenRouter's models are offered, and GET /models.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { Authenticate } from './auth/access';
import { ModelList } from './contract';
import { mockSource } from './mock/source';
import { usable } from './models';

const text = { output_modalities: ['text'] };
const raw = [
  {
    id: 'b/cheap',
    name: 'B: Cheap',
    context_length: 1000,
    architecture: text,
    pricing: { prompt: '0.0000001', completion: '0.0000002' },
    supported_parameters: ['structured_outputs', 'tools'],
  },
  {
    id: 'a/plain',
    name: 'A: Plain',
    context_length: 8000,
    architecture: text,
    pricing: { prompt: '0.000002', completion: '0.00001' },
    supported_parameters: ['structured_outputs'],
  },
  {
    id: 'c/no-schema',
    architecture: text,
    pricing: { prompt: '0.000001', completion: '0.000001' },
    supported_parameters: ['tools'],
  },
  {
    id: 'd/image-out',
    architecture: { output_modalities: ['image'] },
    pricing: { prompt: '0.000001', completion: '0.000001' },
    supported_parameters: ['structured_outputs'],
  },
  {
    id: 'openrouter/auto',
    architecture: text,
    pricing: { prompt: '-1', completion: '-1' },
    supported_parameters: ['structured_outputs'],
  },
];

describe('usable', () => {
  it('keeps the text models that support structured outputs and have a price, by name, with the price per million tokens', () => {
    const models = usable(raw);
    expect(models.map((m) => m.id)).toEqual(['a/plain', 'b/cheap']);
    expect(models[0]).toEqual({
      id: 'a/plain',
      name: 'A: Plain',
      inputPerMillion: 2,
      outputPerMillion: 10,
      contextLength: 8000,
    });
    expect(models[1]?.inputPerMillion).toBeCloseTo(0.1);
  });
});

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  return who === 'admin' || who === 'analyst' || who === 'reader'
    ? { email: `${who}@example.org`, name: who, role: who }
    : null;
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, { authenticate, models: async () => usable(raw) }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const get = (who?: string) => fetch(`${base}/models`, { headers: who ? { 'x-test-user': who } : {} });

describe('GET /models', () => {
  it('gives an administrator the list, in the contract', async () => {
    const res = await get('admin');
    expect(res.status).toBe(200);
    expect(ModelList.parse(await res.json()).models).toHaveLength(2);
  });

  it('refuses everyone else', async () => {
    expect((await get('analyst')).status).toBe(403);
    expect((await get('reader')).status).toBe(403);
    expect((await get()).status).toBe(401);
  });
});
