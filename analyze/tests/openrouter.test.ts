// The real OpenRouter client, with fetch stubbed: how each way a call can go wrong is classified.
// The queue depends on this (analyze/lib/llm-error.ts): a 'provider' error costs the item nothing, an 'answer'
// error counts an attempt. Every other test replaces this module with test/fake-llm.ts, so only this file checks
// that a 429, a timeout, a 402 or a bad answer really ends up as the right kind.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LlmError } from '../lib/llm-error';
import { callJson, callTools, waitWithoutKey, type ChatMessage } from '../lib/openrouter';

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

describe('callTools: one turn of a conversation with tools', () => {
  const tools = [
    { name: 'search', description: 'search', parameters: z.object({ query: z.string() }) },
    { name: 'done', description: 'done', parameters: z.object({}) },
  ];
  const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
  const turn = (extra: Partial<Parameters<typeof callTools>[0]> = {}) =>
    callTools({ model: 'm', messages, tools, ...extra });
  const reply = (message: object, cost = 0.002) =>
    Response.json({ choices: [{ message }], usage: { cost, prompt_tokens: 20, completion_tokens: 8 } });
  const call = (id: string, name: string, args?: unknown) => ({
    id,
    type: 'function',
    function: { name, arguments: args },
  });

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

  it('sends the tools as JSON schema, with the choice, and charges the call', async () => {
    const f = stubFetch(reply({ content: 'words' }));
    const r = await settle(turn({ onUsage: (u) => void usages.push(u) }));
    expect(r).toEqual({ value: expect.objectContaining({ content: 'words', toolCalls: [] }) });
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.tool_choice).toBe('auto');
    expect(body.usage).toEqual({ include: true });
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: expect.objectContaining({
        name: 'search',
        parameters: expect.objectContaining({ required: ['query'] }),
      }),
    });
    expect(usages).toEqual([{ costUsd: 0.002, inputTokens: 20, outputTokens: 8 }]);
  });

  it('returns the tool calls with their arguments as the model wrote them (not parsed)', async () => {
    stubFetch(
      reply({ content: null, tool_calls: [call('a', 'search', '{"query":"x"}'), call('b', 'search', 'not json')] }),
    );
    const r = (await settle(turn())) as { value: Awaited<ReturnType<typeof callTools>> };
    expect(r.value.content).toBeNull();
    expect(r.value.toolCalls).toEqual([
      { id: 'a', name: 'search', arguments: '{"query":"x"}' },
      { id: 'b', name: 'search', arguments: 'not json' },
    ]);
    // ready to append to the conversation
    expect(r.value.message).toEqual({ role: 'assistant', content: null, tool_calls: r.value.toolCalls });
  });

  it('a call with no arguments gets {} (some models send an empty string or nothing)', async () => {
    stubFetch(reply({ tool_calls: [call('a', 'done', ''), call('b', 'done')] }));
    const r = (await settle(turn())) as { value: Awaited<ReturnType<typeof callTools>> };
    expect(r.value.toolCalls.map((c) => c.arguments)).toEqual(['{}', '{}']);
  });

  it('puts earlier tool calls and results back in the wire format', async () => {
    const f = stubFetch(reply({ content: 'ok' }));
    const history: ChatMessage[] = [
      ...messages,
      { role: 'assistant', content: null, tool_calls: [{ id: 'a', name: 'search', arguments: '{"query":"x"}' }] },
      { role: 'tool', tool_call_id: 'a', content: 'found 3' },
    ];
    await settle(turn({ messages: history, toolChoice: 'none' }));
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    // 'none' sends no tools at all (the DeepSeek hosts refuse tool_choice "none"); the history with its tool calls still goes
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
    expect(body.messages[1].tool_calls).toEqual([
      { id: 'a', type: 'function', function: { name: 'search', arguments: '{"query":"x"}' } },
    ]);
    expect(body.messages[2]).toEqual({ role: 'tool', tool_call_id: 'a', content: 'found 3' });
  });

  it('an answer with no words and no tool calls is a bad answer, asked again, and still charged', async () => {
    const f = stubFetch(reply({ content: '  ' }), reply({ content: 'now words' }));
    const r = await settle(turn({ onUsage: (u) => void usages.push(u) }));
    expect(r).toEqual({ value: expect.objectContaining({ content: 'now words' }) });
    expect(f).toHaveBeenCalledTimes(2);
    expect(usages).toHaveLength(2);
  });

  it('a tool call with no name is a bad answer; after answerTries it is an answer error', async () => {
    stubFetch(reply({ tool_calls: [{ id: 'a', function: {} }] }));
    const r = (await settle(turn({ answerTries: 1 }))) as { error: LlmError };
    expect(r.error).toBeInstanceOf(LlmError);
    expect(r.error.kind).toBe('answer');
  });

  it('a provider failure is still the provider’s (same rules as callJson)', async () => {
    stubFetch(status(503), status(503), status(503));
    const r = (await settle(turn())) as { error: LlmError };
    expect(r.error.kind).toBe('provider');
  });
});

describe('waitWithoutKey', () => {
  it('goes straight on when there is a key', async () => {
    await expect(waitWithoutKey('Analysis', { OPENROUTER_API_KEY: 'sk-or-test' })).resolves.toBeUndefined();
  });
});
