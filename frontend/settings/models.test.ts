import { describe, expect, it } from 'vitest';
import type { ModelOption } from '../../api/contract';
import { context, dollars, filterModels, priceChange } from './models';

const m = (id: string, name: string): ModelOption => ({
  id,
  name,
  inputPerMillion: 1,
  outputPerMillion: 2,
  contextLength: 1000,
});
const list = [m('deepseek/deepseek-v4-flash', 'DeepSeek: V4 Flash'), m('openai/gpt-6-sol', 'OpenAI: GPT-6 Sol')];

describe('filterModels', () => {
  it('gives everything for nothing typed', () => expect(filterModels(list, '  ')).toEqual(list));
  it('needs every word, in the name or the id, any case', () => {
    expect(filterModels(list, 'deepseek FLASH').map((x) => x.id)).toEqual(['deepseek/deepseek-v4-flash']);
    expect(filterModels(list, 'gpt 6').map((x) => x.id)).toEqual(['openai/gpt-6-sol']);
    expect(filterModels(list, 'gpt flash')).toEqual([]);
  });
});

describe('dollars and context', () => {
  it('reads prices', () => {
    expect(dollars(0)).toBe('free');
    expect(dollars(0.004)).toBe('<$0.01');
    expect(dollars(0.091)).toBe('$0.09');
    expect(dollars(2)).toBe('$2.00');
    expect(dollars(15)).toBe('$15');
  });
  it('reads context lengths', () => {
    expect(context(1_048_576)).toBe('1M');
    expect(context(2_500_000)).toBe('2.5M');
    expect(context(131_072)).toBe('131K');
  });
});

describe('priceChange', () => {
  const cheap = { ...m('a/cheap', 'Cheap'), inputPerMillion: 0.09, outputPerMillion: 0.18 };
  const dear = { ...m('a/dear', 'Dear'), inputPerMillion: 2, outputPerMillion: 10 };
  it('shows both prices', () =>
    expect(priceChange(cheap, dear)).toBe('input $0.09 → $2.00, output $0.18 → $10 per million tokens'));
  it('shows only the new one when the old model is not listed', () =>
    expect(priceChange(undefined, dear)).toBe('input $2.00, output $10 per million tokens'));
});
