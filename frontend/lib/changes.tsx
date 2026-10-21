'use client';
// Making a change from a page (add accounts, start an ask, cancel one): run it, and say what happened. The person's session is the
// credential, so there is nothing to paste; what the server refuses is shown as the notice. A session that ran out sends the person
// to the login (lib/browserApi.ts).
import { useState } from 'react';

export interface Changes {
  // Runs something that changes data and gives back what it returns; undefined when it failed (the notice says why).
  run: <T>(change: () => Promise<T>) => Promise<T | undefined>;
  notice: string;
  say: (message: string) => void;
}

export function useChanges(): Changes {
  const [notice, say] = useState('');
  const run: Changes['run'] = async (change) => {
    try {
      return await change();
    } catch (err) {
      say(err instanceof Error ? err.message : String(err));
      return undefined;
    }
  };
  return { run, notice, say };
}

export function ChangeNotice({ changes }: { changes: Changes }) {
  return (
    <p className="st-notice" role="status" aria-live="polite">
      {changes.notice}
    </p>
  );
}
