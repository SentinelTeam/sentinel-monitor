// Run async functions one at a time, in the order they were queued, and retry once on a deadlock.
// Used where parallel work (LLM calls) ends in database writes that touch the same rows.
export function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function run<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(() => retryOnDeadlock(fn));
    tail = result.catch(() => undefined);
    return result;
  };
}

const DEADLOCK = '40P01';

export async function retryOnDeadlock<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if ((e as { code?: string }).code !== DEADLOCK) throw e;
    return fn(); // Postgres rolled back one side; the retry runs on its own
  }
}
