// The models a setting could use (Settings → Analysis): OpenRouter's public list (no key needed), kept for an hour so the page does not
// call it every time. Only the models every call here could use: they answer with text, and they support structured outputs, because every call
// sends a strict JSON schema and a model without it would fail each one.
import type { ModelOption } from './contract';

export type ModelStore = () => Promise<ModelOption[]>;

const URL = 'https://openrouter.ai/api/v1/models';
const KEEP_MS = 60 * 60 * 1000;

interface Raw {
  id: string;
  name?: string;
  context_length?: number | null;
  architecture?: { output_modalities?: string[] };
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
}

const perMillion = (perToken: string | undefined) => Number(perToken) * 1_000_000;

export function usable(raw: Raw[]): ModelOption[] {
  return raw
    .filter(
      (m) =>
        m.supported_parameters?.includes('structured_outputs') &&
        m.architecture?.output_modalities?.includes('text') &&
        // OpenRouter's own routers have no price (-1): there is nothing to compare or to cost
        perMillion(m.pricing?.prompt) >= 0 &&
        perMillion(m.pricing?.completion) >= 0,
    )
    .map((m) => ({
      id: m.id,
      name: m.name ?? m.id,
      inputPerMillion: perMillion(m.pricing?.prompt),
      outputPerMillion: perMillion(m.pricing?.completion),
      contextLength: m.context_length ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

let kept: { at: number; models: ModelOption[] } | null = null;

export const openRouterModels: ModelStore = async () => {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.models;
  try {
    const res = await fetch(URL, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`OpenRouter answered ${res.status}`);
    kept = { at: Date.now(), models: usable(((await res.json()) as { data: Raw[] }).data) };
  } catch (err) {
    // An old list is better than none: the prices change slowly.
    if (!kept)
      throw new Error(`could not read the model list from OpenRouter: ${(err as Error).message}`, { cause: err });
  }
  return kept.models;
};
