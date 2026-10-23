import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cutAndNormalize, embedTexts } from './embed';
import { LlmError } from './llm-error';

const opts = { model: 'openai/text-embedding-3-small', dimensions: 2, retryMs: 0 };
// A new Response for every call: a body can be read only once, and the client may try again.
const reply =
  (body: unknown, status = 200) =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('cutAndNormalize', () => {
  it('keeps the first numbers and scales them to length 1', () => {
    expect(cutAndNormalize([3, 4, 12], 2)).toEqual([0.6, 0.8]);
  });

  it('leaves a vector of zeros as zeros', () => {
    expect(cutAndNormalize([0, 0, 5], 2)).toEqual([0, 0]);
  });
});

describe('embedTexts', () => {
  it('returns one vector per text, in the order of the texts, whatever the order of the answer', async () => {
    const fetchMock = vi.fn().mockImplementation(
      reply({
        data: [
          { index: 1, embedding: [0, 2, 9] },
          { index: 0, embedding: [3, 4, 9] },
        ],
        usage: { cost: 0.001, prompt_tokens: 12 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await embedTexts(['a', 'b'], opts);
    expect(out).toEqual([
      [0.6, 0.8],
      [0, 1],
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({ model: opts.model, input: ['a', 'b'] });
  });

  it('reports what the call cost', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(
          reply({ data: [{ index: 0, embedding: [1, 0] }], usage: { cost: 0.0004, prompt_tokens: 20 } }),
        ),
    );
    const onUsage = vi.fn();
    await embedTexts(['a'], { ...opts, onUsage });
    expect(onUsage).toHaveBeenCalledWith({ costUsd: 0.0004, inputTokens: 20, outputTokens: 0 });
  });

  it('makes no call for no texts', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await embedTexts([], opts)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tries again after a 429 and then answers', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(reply({ error: 'slow down' }, 429))
      .mockImplementationOnce(reply({ data: [{ index: 0, embedding: [1, 0] }] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await embedTexts(['a'], opts)).toEqual([[1, 0]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after three tries when the service keeps failing, and blames the provider', async () => {
    const fetchMock = vi.fn().mockImplementation(reply({ error: 'down' }, 503));
    vi.stubGlobal('fetch', fetchMock);
    const err = await embedTexts(['a'], opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).kind).toBe('provider');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not try again after a refusal of the key, and blames the provider', async () => {
    const fetchMock = vi.fn().mockImplementation(reply({ error: 'bad key' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    const err = await embedTexts(['a'], opts).catch((e: unknown) => e);
    expect((err as LlmError).kind).toBe('provider');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('blames the answer when a vector is missing or too short', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(reply({ data: [{ index: 0, embedding: [1] }] })));
    const err = await embedTexts(['a'], opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).kind).toBe('answer');
  });

  it('fails when there is no key', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    await expect(embedTexts(['a'], opts)).rejects.toThrow('OPENROUTER_API_KEY is not set');
  });
});
