// Which hosts OpenRouter may use for a model. An open-weight model such as DeepSeek is served by 15 to 40 hosts at very different prices,
// in different countries and precisions, and some do not support strict JSON schema, which every call here sends. Left alone, OpenRouter
// spreads the calls over them by price. A model listed here is pinned to the hosts named, tried in the order given, and only to hosts that
// support every parameter of the call (require_parameters). A model not listed (the OpenAI ones) is sent as before, with no preference.
// The hosts below were read from OpenRouter's endpoints list on 2026-10-27 (uptime, volume, JSON schema, price): see
// docs/designs/open-source-sol-replacement.md. Hosts are the part of a tag before the "/": "deepinfra/fp8" is "deepinfra".
//   PROVIDER_ROUTES          a JSON object {"model": ["host", ...]} that adds to or replaces the list below; [] for a model removes its pin
//   PROVIDER_DATA_COLLECTION "deny" keeps calls away from hosts that keep or train on prompts (OpenRouter's setting). Off by default: no host
//                            list was checked against it, and a model left with no host answers every call with an error.

export interface ProviderPreferences {
  order: string[];
  only: string[];
  allow_fallbacks: boolean;
  require_parameters: boolean;
  data_collection?: 'deny';
}

export const DEFAULT_ROUTES: Record<string, string[]> = {
  // stage 1 and the cheap jobs: US hosts, fp8, 99.9% uptime or better, tens of thousands of requests an hour
  'deepseek/deepseek-v4-flash': ['deepinfra', 'parasail', 'digitalocean'],
  // the open candidate for stage 2 (not in use): US and EU hosts, fp8, JSON schema
  'deepseek/deepseek-v4-pro-0813': ['deepinfra', 'nebius', 'coreweave', 'together'],
};

// Pins chosen on Settings → Analysis (analyze/lib/overrides.ts): model -> hosts. They replace the defaults above for that model; PROVIDER_ROUTES in .env
// still replaces both.
let stored: Record<string, string[]> = {};
export const setStoredRoutes = (routes: Record<string, string[]>) => void (stored = routes);

export function routeFor(model: string, env: NodeJS.ProcessEnv = process.env): ProviderPreferences | undefined {
  let routes = { ...DEFAULT_ROUTES, ...stored };
  if (env.PROVIDER_ROUTES) {
    let extra: unknown;
    try {
      extra = JSON.parse(env.PROVIDER_ROUTES);
    } catch {
      throw new Error('PROVIDER_ROUTES is not valid JSON: expected {"model": ["host", ...]}');
    }
    if (
      typeof extra !== 'object' ||
      extra === null ||
      Object.values(extra).some((v) => !Array.isArray(v) || v.some((h) => typeof h !== 'string'))
    ) {
      throw new Error('PROVIDER_ROUTES must map a model to a list of host names');
    }
    routes = { ...routes, ...(extra as Record<string, string[]>) };
  }
  const hosts = routes[model];
  if (!hosts?.length) return undefined;
  return {
    order: hosts,
    only: hosts,
    allow_fallbacks: true, // among the hosts named only
    require_parameters: true,
    ...(env.PROVIDER_DATA_COLLECTION === 'deny' ? { data_collection: 'deny' as const } : {}),
  };
}
