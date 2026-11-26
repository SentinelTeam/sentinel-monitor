// Setting a role from the command line, on a real database: the function, and the command itself.
import { spawnSync } from 'node:child_process';
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { listPeople, setRoleByEmail } from '../set-role';

async function person(email: string, role = 'reader', banned = false) {
  await sql`INSERT INTO auth_user (id, name, email, "emailVerified", role, banned) VALUES (${`id-${email}`}, ${email}, ${email}, true, ${role}, ${banned})`;
}
const roleOf = async (email: string) => (await sql`SELECT role FROM auth_user WHERE email = ${email}`)[0]!.role;

beforeEach(resetData);

describe('setRoleByEmail', () => {
  it('changes the role, whatever the capitalisation of the address, and says what it was', async () => {
    await person('jcambrac@gmail.com');
    expect(await setRoleByEmail('JCambrac@Gmail.com', 'admin')).toEqual({
      found: true,
      email: 'jcambrac@gmail.com',
      before: 'reader',
      after: 'admin',
    });
    expect(await roleOf('jcambrac@gmail.com')).toBe('admin');
    expect(await setRoleByEmail(' jcambrac@gmail.com ', 'analyst')).toMatchObject({
      before: 'admin',
      after: 'analyst',
    });
  });

  it('says it did not find a person who has not signed in, and changes nobody else', async () => {
    await person('someone@gmail.com');
    expect(await setRoleByEmail('nobody@gmail.com', 'admin')).toEqual({ found: false });
    expect(await roleOf('someone@gmail.com')).toBe('reader');
  });

  it('reads a role stored as something else as a reader', async () => {
    await person('old@gmail.com', 'user');
    expect(await setRoleByEmail('old@gmail.com', 'admin')).toMatchObject({ before: 'reader' });
  });
});

describe('listPeople', () => {
  it('lists who has signed in, with their roles and bans', async () => {
    await person('a@gmail.com', 'admin');
    await person('b@gmail.com', 'reader', true);
    expect((await listPeople()).map((p) => [p.email, p.role, p.banned]).sort()).toEqual([
      ['a@gmail.com', 'admin', false],
      ['b@gmail.com', 'reader', true],
    ]);
  });
});

// The command, as a person runs it, against the database of the test (DATABASE_URL is the test one here).
describe('pnpm user:role', () => {
  const run = (...args: string[]) =>
    spawnSync('pnpm', ['-s', 'tsx', 'api/auth/set-role-cli.ts', ...args], { encoding: 'utf8', env: process.env });

  it('sets a role and says what it did, and where', async () => {
    await person('jcambrac@gmail.com');
    const r = run('jcambrac@gmail.com', 'admin');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/jcambrac@gmail\.com: reader → admin\s+\(127\.0\.0\.1\/sentinel_test\)/);
    expect(await roleOf('jcambrac@gmail.com')).toBe('admin');
  });

  it('says to sign in first when the person has not, and exits with an error', async () => {
    const r = run('nobody@gmail.com', 'admin');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('has not signed in yet');
    expect(r.stderr).toContain('sign in once with Google');
  });

  it('refuses a role that is not one, with the usage', async () => {
    await person('jcambrac@gmail.com');
    const r = run('jcambrac@gmail.com', 'superuser');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Usage: pnpm user:role <email> <reader|analyst|admin>');
    expect(await roleOf('jcambrac@gmail.com')).toBe('reader');
  });

  it('with no arguments, lists the people', async () => {
    await person('a@gmail.com', 'analyst');
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('People who have signed in');
    expect(r.stdout).toMatch(/analyst\s+a@gmail\.com/);
  });
});
