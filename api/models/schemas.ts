// The shapes of GET /models and GET /models/hosts.
import { z } from 'zod';

export const ModelOption = z.strictObject({
  id: z.string(), // OpenRouter's id, e.g. deepseek/deepseek-v4-flash: what the settings hold
  name: z.string(),
  inputPerMillion: z.number(), // dollars per million input tokens
  outputPerMillion: z.number(),
  contextLength: z.number(),
});
export const ModelList = z.strictObject({ models: z.array(ModelOption) });
export type ModelOption = z.infer<typeof ModelOption>;

// A host of a model (OpenRouter's endpoints list) and whether the rule suggests pinning to it (api/models/hosts.ts).
export const ModelHost = z.strictObject({
  name: z.string(), // the part of OpenRouter's tag before the "/": what a pin names
  inputPerMillion: z.number(),
  quantization: z.string(),
  uptimeDay: z.number(), // percent, last 24 hours
  up: z.boolean(), // its status now is the best one
  structured: z.boolean(), // supports structured outputs: every call here needs it
  suggested: z.boolean(),
});
// pin: whether a pin is suggested at all. A model with few hosts (the OpenAI ones) has no use for one.
export const ModelHosts = z.strictObject({ model: z.string(), pin: z.boolean(), hosts: z.array(ModelHost) });
export type ModelHost = z.infer<typeof ModelHost>;
export type ModelHosts = z.infer<typeof ModelHosts>;
