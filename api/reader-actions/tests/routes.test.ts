// What the readers did, over HTTP, with a fake store: who may report an action, and what a report must look like.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { Authenticate } from '../../auth/access';
import type { Role } from '../../auth/roles';
import type { ReaderActionsStore } from '../store';

const mark = {
  action: 'mark',
  target: 'day:2026-11-24:military.2',
  headline: 'Border clashes widen',
  desk: 'Military',
  items: [12, 15],
};

describe('/reader-actions', () => {
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let base = '';
  let role: Role | null = 'reader';
  const recorded: unknown[] = [];

  const store: ReaderActionsStore = { record: async (person, body) => void recorded.push([person, body]) };
  const authenticate: Authenticate = async () => (role ? { email: `${role}@x.test`, name: 'N', role } : null);
  const post = (body: unknown) =>
    fetch(`${base}/reader-actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    server = createApp({ authenticate, readerActions: store }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('records what a signed-in reader did, under their email', async () => {
    role = 'reader';
    recorded.length = 0;
    const body = { client: 'tui', actions: [mark, { ...mark, action: 'download' }] };
    expect((await post(body)).status).toBe(204);
    expect(recorded).toEqual([['reader@x.test', body]]);
  });

  it('refuses a person who is not signed in, and records nothing', async () => {
    role = null;
    recorded.length = 0;
    expect((await post({ client: 'web', actions: [mark] })).status).toBe(401);
    expect(recorded).toEqual([]);
  });

  it.each([
    ['no client', { actions: [mark] }],
    ['a client we do not have', { client: 'phone', actions: [mark] }],
    ['no actions', { client: 'web', actions: [] }],
    ['an action we do not have', { client: 'web', actions: [{ ...mark, action: 'like' }] }],
    ['an item that is not a number', { client: 'web', actions: [{ ...mark, items: ['12'] }] }],
    ['a field we do not have', { client: 'web', actions: [{ ...mark, person: 'someone@else.test' }] }],
  ])('refuses %s', async (_what, body) => {
    role = 'reader';
    recorded.length = 0;
    expect((await post(body)).status).toBe(400);
    expect(recorded).toEqual([]);
  });

  it('has nothing to read', async () => {
    role = 'admin';
    expect((await fetch(`${base}/reader-actions`)).status).toBe(404);
  });
});
