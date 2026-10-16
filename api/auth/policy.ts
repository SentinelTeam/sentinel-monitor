// Who may sign in and who may change things: the rules of the login, in plain functions so they can be tested and read in one place.
// The configuration is in the environment of the API (docs: deploy/README.md, "Login"):
//   AUTH_ALLOWED_DOMAINS  email domains whose accounts may sign in, e.g. sentinel-team.org (comma-separated)
//   AUTH_ALLOWED_EMAILS   single addresses that may sign in as well, e.g. a contractor's
//   AUTH_ADMIN_EMAILS     who may also change the settings (accounts and lists); they must be allowed to sign in too
// With none of them set, nobody may sign in: the login fails closed.

export interface Policy {
  domains: string[];
  emails: string[];
  admins: string[];
}

const list = (v: string | undefined) =>
  (v ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);

export function readPolicy(env: Record<string, string | undefined> = process.env): Policy {
  return { domains: list(env.AUTH_ALLOWED_DOMAINS), emails: list(env.AUTH_ALLOWED_EMAILS), admins: list(env.AUTH_ADMIN_EMAILS) };
}

export function isAllowed(email: string | null | undefined, p: Policy): boolean {
  const e = (email ?? '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return false;
  return p.emails.includes(e) || p.domains.includes(e.slice(at + 1));
}

export const isAdmin = (email: string | null | undefined, p: Policy): boolean => isAllowed(email, p) && p.admins.includes((email ?? '').trim().toLowerCase());

// Google can refuse other accounts itself (the `hd` option) when the only rule is one domain. With single addresses allowed as well,
// or several domains, Google would refuse them too, so it is left to isAllowed.
export const googleDomainHint = (p: Policy): string | undefined => (p.domains.length === 1 && p.emails.length === 0 ? p.domains[0] : undefined);

// The login is off only on a developer's machine, on purpose, and only when that machine says so twice: AUTH_MODE=off and
// NODE_ENV=development (pnpm api:dev sets it). The services on the server do not set NODE_ENV, so a stray AUTH_MODE=off in their .env
// changes nothing.
export const authDisabled = (env: Record<string, string | undefined> = process.env): boolean => env.AUTH_MODE === 'off' && env.NODE_ENV === 'development';
