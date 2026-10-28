// The hosts of a model, from OpenRouter's endpoints list (no key needed), and which of them to suggest pinning the model to (analyze/lib/routing.ts
// says why a pin: an open-weight model is served by many hosts of very different precision, price and country). The rule is only a start:
// the person sees the suggestion and decides. It cannot know a host's country or how much traffic it carries, which the pins chosen by hand weighed.
//   suggested: supports structured outputs, is up now, was up at least 99% of the last day, and runs fp8 or better; the three cheapest.
import type { ModelHost, ModelHosts } from './contract';

export type HostStore = (model: string) => Promise<ModelHosts>;

interface RawEndpoint {
  tag: string;
  quantization?: string | null;
  status?: number;
  uptime_last_1d?: number | null;
  pricing?: { prompt?: string };
  supported_parameters?: string[];
}

const PRECISE = ['fp8', 'bf16', 'fp16', 'fp32'];
const SUGGEST = 3;
// A model with fewer hosts than this is a vendor's own (OpenAI, Anthropic, Google): pinning it gains nothing.
const PIN_FROM = 4;

export function toHosts(model: string, raw: RawEndpoint[]): ModelHosts {
  // A host can have several endpoints (regions): keep its cheapest.
  const byName = new Map<string, ModelHost>();
  for (const e of raw) {
    const name = e.tag.split('/')[0] ?? e.tag;
    const host: ModelHost = {
      name,
      inputPerMillion: Number(e.pricing?.prompt) * 1_000_000,
      quantization: e.quantization ?? 'unknown',
      uptimeDay: Math.round((e.uptime_last_1d ?? 0) * 10) / 10,
      up: e.status === 0,
      structured: !!e.supported_parameters?.includes('structured_outputs'),
      suggested: false,
    };
    const have = byName.get(name);
    if (!have || host.inputPerMillion < have.inputPerMillion) byName.set(name, host);
  }
  const hosts = [...byName.values()]
    .filter((h) => h.inputPerMillion >= 0)
    .sort((a, b) => a.inputPerMillion - b.inputPerMillion || a.name.localeCompare(b.name));
  hosts
    .filter((h) => h.structured && h.up && h.uptimeDay >= 99 && PRECISE.includes(h.quantization))
    .slice(0, SUGGEST)
    .forEach((h) => (h.suggested = true));
  return { model, pin: hosts.length >= PIN_FROM, hosts };
}

const KEEP_MS = 5 * 60 * 1000;
const kept = new Map<string, { at: number; value: ModelHosts }>();

export const openRouterHosts: HostStore = async (model) => {
  const have = kept.get(model);
  if (have && Date.now() - have.at < KEEP_MS) return have.value;
  // The id is author/slug: each part is a path segment of its own.
  const path = model.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`https://openrouter.ai/api/v1/models/${path}/endpoints`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status} for the hosts of ${model}`);
  const body = (await res.json()) as { data?: { endpoints?: RawEndpoint[] } };
  const value = toHosts(model, body.data?.endpoints ?? []);
  kept.set(model, { at: Date.now(), value });
  return value;
};
