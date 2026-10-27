import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { callJson } from '../lib/openrouter';
import { DEFAULT_ROUTES, routeFor } from '../lib/routing';

describe('routeFor', () => {
  it('pins a DeepSeek model to the hosts named, in order, only to hosts that take every parameter', () => {
    expect(routeFor('deepseek/deepseek-v4-flash', {})).toEqual({
      order: ['deepinfra', 'parasail', 'digitalocean'],
      only: ['deepinfra', 'parasail', 'digitalocean'],
      allow_fallbacks: true,
      require_parameters: true,
    });
  });

  it('leaves a model that is not listed alone, as the OpenAI ones always were', () => {
    expect(routeFor('openai/gpt-6-sol', {})).toBeUndefined();
    expect(routeFor('openai/gpt-6-luna', {})).toBeUndefined();
  });

  it('adds, replaces and removes pins from PROVIDER_ROUTES, and can refuse hosts that keep prompts', () => {
    const env = {
      PROVIDER_ROUTES: JSON.stringify({
        'deepseek/deepseek-v4-flash': ['sail-research'],
        'deepseek/deepseek-v4-pro-0813': [],
        'other/model': ['x'],
      }),
      PROVIDER_DATA_COLLECTION: 'deny',
    };
    expect(routeFor('deepseek/deepseek-v4-flash', env)).toMatchObject({
      only: ['sail-research'],
      data_collection: 'deny',
    });
    expect(routeFor('deepseek/deepseek-v4-pro-0813', env)).toBeUndefined();
    expect(routeFor('other/model', env)?.only).toEqual(['x']);
  });

  it('refuses a PROVIDER_ROUTES it cannot read, loudly, instead of silently routing everywhere', () => {
    expect(() => routeFor('deepseek/deepseek-v4-flash', { PROVIDER_ROUTES: '{nope' })).toThrow(/not valid JSON/);
    expect(() => routeFor('deepseek/deepseek-v4-flash', { PROVIDER_ROUTES: '{"m": "deepinfra"}' })).toThrow(
      /list of host names/,
    );
  });

  it('names every host once and in lower case, as OpenRouter writes them', () => {
    for (const hosts of Object.values(DEFAULT_ROUTES)) {
      expect(new Set(hosts).size).toBe(hosts.length);
      for (const h of hosts) expect(h).toMatch(/^[a-z0-9-]+$/);
    }
  });
});

describe('callJson sends the routing', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'k';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
  });

  const call = async (model: string) => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return Response.json({
        choices: [{ message: { content: '{"ok":true}' } }],
        usage: { cost: 0.001, prompt_tokens: 10, completion_tokens: 5 },
      });
    });
    const out = await callJson({
      model,
      system: 's',
      user: 'u',
      schema: z.object({ ok: z.boolean() }),
      schemaName: 'test',
      effort: 'low',
    });
    expect(out).toEqual({ ok: true });
    return bodies[0]!;
  };

  it('puts the pinned hosts in the request for DeepSeek, and nothing for OpenAI', async () => {
    expect((await call('deepseek/deepseek-v4-flash')).provider).toMatchObject({
      only: ['deepinfra', 'parasail', 'digitalocean'],
      require_parameters: true,
    });
    expect((await call('openai/gpt-6-sol')).provider).toBeUndefined();
  });
});
