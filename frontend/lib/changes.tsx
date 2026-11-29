'use client';
// Making a change from a page (add accounts, start an ask, cancel one): run it, and say what happened. The person's session is the
// credential, so there is nothing to paste; what the server refuses is shown as the notice. A session that ran out sends the person
// to the login (lib/browserApi.ts).
import { useCallback, useState } from 'react';

export interface Changes {
  // Runs something that changes data and gives back what it returns; undefined when it failed (the notice says why).
  run: <T>(change: () => Promise<T>) => Promise<T | undefined>;
  notice: string;
  failed: boolean; // the notice says why something did not happen: shown so it is not missed
  say: (message: string) => void;
  fail: (message: string) => void;
}

export function useChanges(): Changes {
  const [{ notice, failed }, set] = useState({ notice: '', failed: false });
  // Stable, as the setter they wrap: the pages that poll list them in their effects.
  const say = useCallback((message: string) => set({ notice: message, failed: false }), []);
  const fail = useCallback((message: string) => set({ notice: message, failed: true }), []);
  const run: Changes['run'] = async (change) => {
    try {
      return await change();
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
      return undefined;
    }
  };
  return { run, notice, failed, say, fail };
}

export function ChangeNotice({ changes }: { changes: Changes }) {
  return (
    <p className={changes.failed && changes.notice ? 'st-notice err' : 'st-notice'} role="status" aria-live="polite">
      {changes.notice}
    </p>
  );
}
