// Sample accounts for the Twitter settings page, until it reads the real ones from the API. Handles are the public ones from the
// old tool's lists; the polls and errors are made up. Times are fixed so the server and the browser print the same page.
import { tierOf, type Account } from './twitter';

const LISTS: Record<string, string[]> = {
  signal: ['artoriastech', 'chefjoseandres', 'ChinaBugle', 'CNASdc', 'criticalthreats', 'elder_plinius', 'ELuttwak', 'JgaltTweets', 'NWSSWPC', 'OSINTNW', 'SecDef', 'sentdefender', 'SteveWitkoff', 'VOCPEnglish'],
  whitehouse: ['DODResponse', 'howardlutnick', 'JDVance', 'marcorubio', 'PressSec', 'RapidResponse47', 'SecRubio', 'VP', 'WhiteHouse'],
  forecasting: ['Domahhhh', 'JGalt', 'MickBransfield', 'PTetlock', 'shayne_coplan'],
  freight: ['FreightWaves', 'SpencerHakimian', 'FreightAlley'],
  'ai-og': ['AIHegemonyMemes', 'aixbt_agent', 'truth_terminal'],
  'nuno-following': ['zackmdavis', 'zeta_globin', 'zetalyrae', 'zheanxu', 'zmkzmkz', 'WhiteHouse', 'SecDef'],
};

const POLLED = ['2026-10-15T09:41:00Z', '2026-10-15T09:12:00Z', '2026-10-15T08:30:00Z', '2026-10-14T22:05:00Z', '2026-10-14T16:48:00Z'];

function build(): Account[] {
  const lists = new Map<string, string[]>();
  for (const [list, names] of Object.entries(LISTS)) for (const n of names) lists.set(n, [...(lists.get(n) ?? []), list]);
  const accounts: Account[] = [...lists.entries()].map(([username, l], i) => {
    const sorted = l.sort();
    return { username, lists: sorted, tier: tierOf(sorted), status: 'active', lastPolledAt: POLLED[i % POLLED.length]!, lastError: null };
  });
  accounts.push(
    { username: 'old_handle_2019', lists: ['nuno-following'], tier: 2, status: 'not_found', lastPolledAt: '2026-10-11T03:00:00Z', lastError: 'the API returned nothing twice in a row: renamed, suspended or deleted' },
    { username: 'noisy_account', lists: [], tier: 2, status: 'paused', lastPolledAt: '2026-10-09T12:00:00Z', lastError: null },
  );
  return accounts.sort((a, b) => a.username.toLowerCase().localeCompare(b.username.toLowerCase()));
}

export const MOCK_ACCOUNTS: Account[] = build();
