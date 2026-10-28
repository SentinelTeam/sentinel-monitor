// The model picker's list: which models match what is typed, and how a price and a context length read.
import type { ModelOption } from '../../api/contract';

// Every word typed must be in the name or the id (deepseek flash, gpt 6).
export function filterModels(models: ModelOption[], text: string): ModelOption[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return models;
  return models.filter((m) => {
    const hay = `${m.name} ${m.id}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function dollars(perMillion: number): string {
  if (perMillion === 0) return 'free';
  if (perMillion < 0.01) return '<$0.01';
  return `$${perMillion < 1 ? perMillion.toFixed(2) : perMillion.toFixed(perMillion < 10 ? 2 : 0)}`;
}

export function context(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  return `${Math.round(tokens / 1000)}K`;
}

// What a change of model does to the price, in words: "input $0.09 → $2.00, output $0.18 → $10.00 per million tokens". `from` is not in the list
// (an id that OpenRouter no longer offers): then only the new price is given.
export function priceChange(from: ModelOption | undefined, to: ModelOption): string {
  const now = `input ${dollars(to.inputPerMillion)}, output ${dollars(to.outputPerMillion)}`;
  if (!from) return `${now} per million tokens`;
  return `input ${dollars(from.inputPerMillion)} → ${dollars(to.inputPerMillion)}, output ${dollars(from.outputPerMillion)} → ${dollars(to.outputPerMillion)} per million tokens`;
}
