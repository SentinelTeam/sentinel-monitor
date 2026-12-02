// Set the role of a person, or list the people. Run: pnpm user:role you@example.com admin   ·   pnpm user:role (no arguments: the list)
// It works on the database in DATABASE_URL, and says which. On the server: docker compose --env-file .env -f deploy/docker-compose.yml run --rm api pnpm user:role <email> <role>
import 'dotenv/config';
import { client } from '../../store/db';
import { isRole, ROLES } from './roles';
import { listPeople, setRoleByEmail } from './set-role';

const [email, role] = process.argv.slice(2);
const where = (() => {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}${u.pathname}`;
  } catch {
    return 'the database in DATABASE_URL';
  }
})();

try {
  if (!email) {
    console.log(`People who have signed in (${where}):`);
    for (const p of await listPeople()) console.log(`  ${p.role.padEnd(8)} ${p.email}${p.banned ? '  (banned)' : ''}`);
  } else if (!role || !isRole(role)) {
    console.error(`Usage: pnpm user:role <email> <${ROLES.join('|')}>`);
    process.exitCode = 2;
  } else {
    const change = await setRoleByEmail(email, role);
    if (!change.found) {
      console.error(`${email} has not signed in yet (${where}): sign in once with Google, then run this again.`);
      process.exitCode = 1;
    } else {
      console.log(`${change.email}: ${change.before} → ${change.after}   (${where})`);
    }
  }
} finally {
  await client.end();
}
