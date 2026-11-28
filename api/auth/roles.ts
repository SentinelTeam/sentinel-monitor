// The roles of the login, from the least to the most:
//   reader   anyone who signed in and nobody has said otherwise about: the Digest, the Weekly, the Map and Possibly new
//   analyst  also Research (with Browse), Countries and 4chan's unrated list
//   admin    also Settings (the Twitter accounts and lists) and the Users screen (who has which role)
// A role is a word stored on the user (auth_user.role): the only place roles live. An administrator changes them in Settings → Users; the first one is made
// with `pnpm user:role` (set-role-cli.ts).
export const ROLES = ['reader', 'analyst', 'admin'] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { reader: 0, analyst: 1, admin: 2 };

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);

// Is this role at least as much as `minimum`?
export const atLeast = (role: Role, minimum: Role): boolean => RANK[role] >= RANK[minimum];

// The role stored on a user, as a role: nothing, or something we do not know, is the least; several (a,b) is the highest.
export function roleOf(stored: string | null | undefined): Role {
  const known = (stored ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(isRole);
  return known.sort((a, b) => RANK[b] - RANK[a])[0] ?? 'reader';
}
