// What kind of failure an LLM call had, because the queue treats them differently (docs/designs/analysis-pipeline.md):
//   provider  the service failed or refused us (429, 5xx, timeout, no network, bad key, no credit): not the item's
//             fault. The item waits and is tried again; no attempt is counted.
//   answer    the service answered, but not with something we can use (not JSON, wrong schema, empty): counts an
//             attempt. After MAX_ATTEMPTS the item is marked failed.
export type LlmErrorKind = 'provider' | 'answer';

export class LlmError extends Error {
  constructor(
    message: string,
    readonly kind: LlmErrorKind,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

// Anything that is not an LlmError (a bug, the database) is not blamed on the item either.
export const isAnswerError = (e: unknown): boolean => e instanceof LlmError && e.kind === 'answer';
