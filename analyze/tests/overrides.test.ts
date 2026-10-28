// What a stored setting does to MODELS and to the pins, and that removing it goes back to what config.ts says.
import { afterEach, describe, expect, it } from 'vitest';
import { MODELS } from '../config';
import { applyOverrides } from '../lib/overrides';
import { routeFor } from '../lib/routing';

const base = { ...MODELS };
afterEach(() => applyOverrides([]));

describe('applyOverrides', () => {
  it('puts a stored model in MODELS, and only that one', () => {
    applyOverrides([{ key: 'triage', value: 'acme/new-model', hosts: null }]);
    expect(MODELS.triage).toBe('acme/new-model');
    expect(MODELS.review).toBe(base.review);
  });

  it('goes back to the base when the row is gone', () => {
    applyOverrides([{ key: 'triage', value: 'acme/new-model', hosts: null }]);
    applyOverrides([]);
    expect(MODELS.triage).toBe(base.triage);
  });

  it('ignores a key that is not a model setting', () => {
    applyOverrides([{ key: 'nonsense', value: 'x/y', hosts: ['a'] }]);
    expect(MODELS).toEqual(base);
    expect(routeFor('x/y', {})).toBeUndefined();
  });

  it('pins the stored model to the stored hosts, and no pin when the hosts are null', () => {
    applyOverrides([{ key: 'triage', value: 'acme/new-model', hosts: ['hosta', 'hostb'] }]);
    expect(routeFor('acme/new-model', {})?.only).toEqual(['hosta', 'hostb']);
    applyOverrides([{ key: 'triage', value: 'acme/new-model', hosts: null }]);
    expect(routeFor('acme/new-model', {})).toBeUndefined();
  });

  it('lets a stored pin replace the default one, and an empty list remove it', () => {
    applyOverrides([{ key: 'triage', value: 'deepseek/deepseek-v4-flash', hosts: ['hosta'] }]);
    expect(routeFor('deepseek/deepseek-v4-flash', {})?.only).toEqual(['hosta']);
    applyOverrides([{ key: 'triage', value: 'deepseek/deepseek-v4-flash', hosts: [] }]);
    expect(routeFor('deepseek/deepseek-v4-flash', {})).toBeUndefined();
  });

  it('keeps PROVIDER_ROUTES above a stored pin', () => {
    applyOverrides([{ key: 'triage', value: 'acme/new-model', hosts: ['hosta'] }]);
    expect(routeFor('acme/new-model', { PROVIDER_ROUTES: '{"acme/new-model":["hostz"]}' })?.only).toEqual(['hostz']);
  });
});
