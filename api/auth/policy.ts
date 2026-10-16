// Who may sign in and who may change things: the rules of the login, in plain functions so they can be tested and read in one place.
// The configuration is in the environment of the API (docs: deploy/README.md, "Login"):
//   AUTH_ALLOWED_DOMAINS  email domains whose accounts may sign in, e.g. sentinel-team.org (comma-separated)
//   AUTH_ALLOWED_EMAILS   single addresses that may sign in as well, e.g. a contractor's
//   AUTH_ADMIN_EMAILS     who is always an administrator (api/auth/roles.ts), whatever role is stored for them
//   AUTH_ALLOW_ANY_GOOGLE_ACCOUNT=true   anyone with a verified Google account may sign in (as a reader, until an admin says more); the two lists
//                         above are then not looked at
// With none of these set, nobody may sign in: the login fails closed.

export interface Policy {
  domains: string[];
  emails: string[];
  admins: string[];
  openSignIn: boolean;
}

const list = (v: string | undefined) =>
  (v ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);

export function readPolicy(env: Record<string, string | undefined> = process.env): Policy {
  return {
    domains: list(env.AUTH_ALLOWED_DOMAINS),
    emails: list(env.AUTH_ALLOWED_EMAILS),
    admins: list(env.AUTH_ADMIN_EMAILS),
    openSignIn: ['true', 'on', '1', 'yes'].includes((env.AUTH_ALLOW_ANY_GOOGLE_ACCOUNT ?? '').trim().toLowerCase()),
  };
}

export function isAllowed(email: string | null | undefined, p: Policy): boolean {
  const e = (email ?? '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1 || at === e.length - 1) return false;
  return p.openSignIn || p.emails.includes(e) || p.domains.includes(e.slice(at + 1));
}

// Always an administrator, whatever role is stored for the address. (Google has verified the address: nobody can claim one that is not theirs.)
export const isAdmin = (email: string | null | undefined, p: Policy): boolean => isAllowed(email, p) && p.admins.includes((email ?? '').trim().toLowerCase());

// Google can refuse other accounts itself (the `hd` option) when the only rule is one domain. With single addresses allowed as well,
// or several domains, Google would refuse them too, so it is left to isAllowed.
export const googleDomainHint = (p: Policy): string | undefined => (!p.openSignIn && p.domains.length === 1 && p.emails.length === 0 ? p.domains[0] : undefined);

// The login is off only on a developer's machine, on purpose, and only when that machine says so twice: AUTH_MODE=off and
// NODE_ENV=development (pnpm api:dev sets it). The services on the server do not set NODE_ENV, so a stray AUTH_MODE=off in their .env
// changes nothing.
export const authDisabled = (env: Record<string, string | undefined> = process.env): boolean => env.AUTH_MODE === 'off' && env.NODE_ENV === 'development';
