// What a worker does when a batch fails (docs/designs/analysis-pipeline.md, rule 5).
import { isAnswerError } from './llm-error';
import { badAnswer, release } from './queue';

// A bad answer counts an attempt. Anything else (the provider failing, a bug, the database) is not the items' fault:
// they are given back and wait a little.
export async function failBatch(e: unknown, ids: number[], owner: string, label: string): Promise<void> {
  const message = (e as Error).message ?? String(e);
  if (isAnswerError(e)) {
    await badAnswer(ids, owner, message);
    console.error(`[${label}] ${ids.length} items: bad answer, attempt counted: ${message}`);
  } else {
    await release(ids, owner);
    console.error(`[${label}] ${ids.length} items released, nothing counted: ${message}`);
  }
}
