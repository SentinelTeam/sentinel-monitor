// The API's responses: the one shape the server and the reading pages agree on. The server checks every response against these before
// sending it, so the two can't drift apart without failing loudly.
// Each feature keeps its own shapes next to its routes (api/<feature>/schemas.ts); this file gathers them, and is what the pages import.
export { ItemKind } from './lib/schemas';
export * from './digests/schemas';
export * from './weekly-digests/schemas';
export * from './items/schemas';
export * from './map/schemas';
export * from './trends/schemas';
export * from './possibly-new/schemas';
export * from './country-leads/schemas';
export * from './forecast-questions/schemas';
export * from './reader-actions/schemas';
export * from './twitter/schemas';
export * from './lookups/schemas';
export * from './web-search/schemas';
export * from './research/schemas';
export * from './auth/schemas';
export * from './users/schemas';
export * from './models/schemas';
export * from './analysis-settings/schemas';
