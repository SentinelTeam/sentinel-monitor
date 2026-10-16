// drizzle-kit (db:migrate, db:generate) connects with `pg`, which since 8.x reads sslmode=require as full certificate verification.
// DigitalOcean's databases are signed by their own authority, so that fails with SELF_SIGNED_CERT_IN_CHAIN (and drizzle-kit does not print it).
// The rest of the repo (postgres.js, store/db.ts) treats sslmode=require as "encrypted, certificate not verified"; this gives drizzle-kit the same.
// Verifying properly would take DigitalOcean's CA certificate: ssl: { ca }.
export function drizzleCredentials(connectionString: string) {
  const u = new URL(connectionString);
  const mode = u.searchParams.get('sslmode');
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)),
    ssl: mode && mode !== 'disable' ? ({ rejectUnauthorized: false } as const) : (false as const),
  };
}
