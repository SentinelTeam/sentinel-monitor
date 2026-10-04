// Settings for the analysis pipeline. Models can be overridden in .env without code changes.
import 'dotenv/config';
import type { Effort } from './lib/openrouter';

export const MODELS = {
  triage: process.env.MODEL_TRIAGE ?? 'openai/gpt-5.6-luna', // cheap: sees every item
  attach: process.env.MODEL_ATTACH ?? 'openai/gpt-5.6-sol', // judgement: same story or not
  update: process.env.MODEL_UPDATE ?? 'openai/gpt-5.6-sol', // writes titles and summaries
};

export const EFFORT: Record<keyof typeof MODELS, Effort> = { triage: 'low', attach: 'low', update: 'low' };

export const PROMPTS = { triage: 'triage.v1', attach: 'attach.v1', update: 'update.v1' };

// Desks. Every relevant item is tagged with one or more of these; each desk groups its own stories.
export const TOPIC_SCOPES: Record<string, string> = {
  ai: 'AI capabilities, labs and model releases, AI safety and governance, compute and chips, AI misuse',
  military: 'armed conflict, military movements and exercises, weapons and arms transfers',
  nuclear: 'nuclear weapons, tests, doctrine, nuclear plants and materials',
  cyber: 'major cyberattacks, attacks on infrastructure, state hacking, critical vulnerabilities',
  biosecurity: 'outbreaks, pandemics, novel pathogens, biological weapons, lab safety',
  disasters: 'large natural or industrial disasters, extreme weather with large impact',
  finance: 'systemic financial or economic shocks, sanctions, trade restrictions',
  extremism: 'terrorism, violent extremism, political violence',
  disinfo: 'state influence operations and coordinated disinformation',
};
export const COUNTRY_SCOPE = /^country:[A-Z]{3}$/; // ISO 3166-1 alpha-3, e.g. country:CHN

export const isValidScope = (s: string) => s in TOPIC_SCOPES || COUNTRY_SCOPE.test(s);

export const LIMITS = {
  triageBatch: 25, // items per triage call
  attachBatch: 25, // items per attach call
  maxStoryCards: 300, // open stories shown to one attach call
  openStoryDays: 7, // a story is offered to attach while it was seen in the last N days
  itemChars: 600, // text per item sent to a model
  concurrency: 6, // LLM calls in flight
};
