// The real OpenRouter client, with fetch stubbed: how each way a call can go wrong is classified.
// The queue depends on this (analyze/lib/llm-error.ts): a 'provider' error costs the item nothing, an 'answer'
// error counts an attempt. Every other test replaces this module with test/fake-llm.ts, so only this file checks
// that a 429, a timeout, a 402 or a bad answer really ends up as the right kind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LlmError } from '../lib/llm-error';
import { callJson } from '../lib/openrouter';

type Reply = Response | Error;
const ok = (content: string, cost = 0.001) =>
  Response.json({ choices: [{ message: { content } }], usage: { cost, prompt_tokens: 10, completion_tokens: 5 } });
const status = (code: number, body = 'nope') => new Response(body, { status: code });
const good = () => ok('{"ok":true}');

// Stubs fetch with one reply per call, in order (an Error is thrown, as fetch does for no network or a timeout).
function stubFetch(...replies: Reply[]) {
  const fn = vi.fn(async () => {
    const next = replies.shift();
    if (!next) throw new Error('the test did not script this call');
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const usages: { costUsd: number }[] = [];
const run = (answerTries?: number) =>
  callJson({
    model: 'm',
    system: 's',
    user: 'u',
    schema: z.object({ ok: z.boolean() }),
    schemaName: 'test',
    answerTries,
    onUsage: (u) => void usages.push(u),
  });

// Runs a call to its end through the retry sleeps (2 s, then 4 s) without waiting for them.
async function settle(p: Promise<unknown>) {
  const outcome = p.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return outcome;
}

describe('callJson: what a failed call is blamed on', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'k';
    usages.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
  });

  it('a 429 or a 5xx that clears is retried inside the call, and the caller never sees it', async () => {
    const f = stubFetch(status(429), status(503), good());
    expect(await settle(run())).toEqual({ value: { ok: true } });
    expect(f).toHaveBeenCalledTimes(3);
    expect(usages).toHaveLength(1); // only the answered call is charged
  });

  it.each([429, 500, 502, 503])('a %i that never clears is a provider error after three tries', async (code) => {
    const f = stubFetch(status(code), status(code), status(code));
    const r = (await settle(run())) as { error: LlmError };
    expect(r.error).toBeInstanceOf(LlmError);
    expect(r.error.kind).toBe('provider');
    expect(r.error.message).toContain(String(code));
    expect(f).toHaveBeenCalledTimes(3);
    expect(usages).toHaveLength(0); // nothing answered, nothing charged
  });

  it('fetch failing (no network, a timeout) is the provider’s, not the item’s', async () => {
    const f = stubFetch(new TypeError('fetch failed'), new Error('The operation was aborted due to timeout'), good());
    expect(await settle(run())).toEqual({ value: { ok: true } });
    expect(f).toHaveBeenCalledTimes(3);

    stubFetch(new TypeError('fetch failed'), new TypeError('fetch failed'), new TypeError('fetch failed'));
    const r = (await settle(run())) as { error: LlmError };
    expect(r.error).toBeInstanceOf(LlmError);
    expect(r.error.kind).toBe('provider');
  });

  it.each([401, 402, 403, 404])('a %i is our key, credit or model name: provider error, not retried', async (code) => {
    const f = stubFetch(status(code));
    const r = (await settle(run())) as { error: LlmError };
    expect(r.error.kind).toBe('provider');
    expect(f).toHaveBeenCalledTimes(1); // retrying cannot fix it
  });

  it('any other 4xx is the request itself: an answer error, not retried', async () => {
    const f = stubFetch(status(400, 'schema rejected'));
    const r = (await settle(run())) as { error: LlmError };
    expect(r.error.kind).toBe('answer');
    expect(r.error.message).toContain('schema rejected');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('an answer that is not JSON, empty or the wrong shape is an answer error, retried three times', async () => {
    for (const bad of ['not json at all', '', '{"ok":"yes"}']) {
      const f = stubFetch(ok(bad), ok(bad), ok(bad));
      const r = (await settle(run())) as { error: LlmError };
      expect(r.error).toBeInstanceOf(LlmError);
      expect(r.error.kind).toBe('answer');
      expect(f).toHaveBeenCalledTimes(3);
    }
  });

  it('answerTries: 1 asks once for an answer that is not usable, and the error is still an answer error', async () => {
    for (const bad of ['not json at all', '', '{"ok":"yes"}']) {
      const f = stubFetch(ok(bad), good());
      const r = (await settle(run(1))) as { error: LlmError };
      expect(r.error).toBeInstanceOf(LlmError);
      expect(r.error.kind).toBe('answer');
      expect(f).toHaveBeenCalledTimes(1); // the good answer scripted after it is never asked for
      expect(usages).toHaveLength(1); // and the bad one is charged
      usages.length = 0;
    }
  });

  it('answerTries: 2 allows one more try, then gives up', async () => {
    const f = stubFetch(ok('nope'), ok('nope'), good());
    const r = (await settle(run(2))) as { error: LlmError };
    expect(r.error.kind).toBe('answer');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('answerTries does not touch the provider failing: a 503 is still retried, and then a bad answer stops it', async () => {
    const f = stubFetch(status(503), status(429), good());
    expect(await settle(run(1))).toEqual({ value: { ok: true } });
    expect(f).toHaveBeenCalledTimes(3);

    const g = stubFetch(status(503), ok('nope'), good());
    const r = (await settle(run(1))) as { error: LlmError };
    expect(r.error.kind).toBe('answer');
    expect(g).toHaveBeenCalledTimes(2); // the provider failure and one bad answer; the good one is not reached
  });

  it('without answerTries a bad answer is asked for three times, as before', async () => {
    const f = stubFetch(ok('nope'), ok('nope'), ok('nope'));
    await settle(run());
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('a bad answer followed by a good one succeeds, and both calls are charged', async () => {
    stubFetch(ok('{"ok":"yes"}', 0.002), ok('{"ok":true}', 0.003));
    expect(await settle(run())).toEqual({ value: { ok: true } });
    expect(usages.map((u) => u.costUsd)).toEqual([0.002, 0.003]);
  });

  it('a 200 whose body is an error is the provider’s, and it is still charged if it says what it cost', async () => {
    stubFetch(
      Response.json({ error: { message: 'upstream down' }, usage: { cost: 0.004 } }),
      Response.json({ error: { message: 'upstream down' } }),
      Response.json({ error: { message: 'upstream down' } }),
    );
    const r = (await settle(run())) as { error: LlmError };
    expect(r.error.kind).toBe('provider');
    expect(r.error.message).toContain('upstream down');
    expect(usages[0]?.costUsd).toBe(0.004);
  });

  it('a missing key is a plain error, not an LlmError: nobody should blame an item for it', async () => {
    delete process.env.OPENROUTER_API_KEY;
    const f = stubFetch();
    const r = (await settle(run())) as { error: unknown };
    expect(r.error).toBeInstanceOf(Error);
    expect(r.error).not.toBeInstanceOf(LlmError);
    expect(f).not.toHaveBeenCalled();
  });
});
