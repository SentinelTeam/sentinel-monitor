'use client';
// The Users screen: who has signed in, which role each has, and who is banned. Changes go to the API (api/users.ts), which says no to what an
// administrator must not do; the buttons are off for those rows. The list is read again after every change.
import { useState } from 'react';
import type { ApiUser } from '../../api/contract';
import { usersApi } from '../lib/browserApi';
import { ChangeNotice, useChanges } from '../lib/changes';
import * as f from '../lib/format';
import { ROLES, ROLE_HELP } from '../lib/roles';
import { rightsOn } from './users';

export function UsersTable({ initial, myEmail }: { initial: ApiUser[]; myEmail: string }) {
  const [users, setUsers] = useState(initial);
  const [banning, setBanning] = useState<string | null>(null); // the id of the row whose ban is being asked for
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const changes = useChanges();

  async function apply(change: () => Promise<unknown>, said: string) {
    setBusy(true);
    const done = await changes.run(change);
    if (done !== undefined) changes.say(said);
    try {
      setUsers(await usersApi.list());
    } catch (err) {
      changes.say(`Changed, but the page could not read the result: ${(err as Error).message}`);
    }
    setBusy(false);
  }

  return (
    <>
      <div className="head-title">
        <h2 className="st-title">Users</h2>
        <span className="info">
          <button type="button" className="info-icon" aria-label="About this section">
            i
          </button>
          <span className="info-tip" role="tooltip">
            Everyone who signed in with Google. A new person is a reader.{' '}
            {ROLES.map((r) => `${r}: ${ROLE_HELP[r]}.`).join(' ')} A change takes effect at the person's next click. A
            banned person cannot sign in. You cannot change or ban yourself, so there is always one administrator left.
          </span>
        </span>
        <span className="mono muted st-count">{f.plural(users.length, 'person', 'people')}</span>
      </div>
      <ChangeNotice changes={changes} />

      <div className="st-grid us-grid st-head" aria-hidden="true">
        <span>Person</span>
        <span>Role</span>
        <span>Signed up</span>
        <span>Status</span>
        <span />
      </div>
      {users.map((u) => {
        const rights = rightsOn(u, myEmail);
        return (
          <div key={u.id} className={`st-grid us-grid st-row${u.banned ? ' off' : ''}`}>
            <span className="st-name">
              {u.email}
              {u.name && u.name !== u.email && <span className="muted us-name"> {u.name}</span>}
            </span>
            <span>
              {rights.role ? (
                <select
                  value={u.role}
                  disabled={busy}
                  aria-label={`Role of ${u.email}`}
                  onChange={(e) =>
                    apply(() => usersApi.setRole(u.id, e.target.value), `${u.email} is now ${e.target.value}.`)
                  }
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              ) : (
                <span>
                  {u.role} <span className="muted">· you</span>
                </span>
              )}
            </span>
            <span className="mono muted">{f.dayMonthTime(u.createdAt)}</span>
            <span className="muted">
              {u.banned ? <span className="warn">banned{u.banReason ? `: ${u.banReason}` : ''}</span> : 'active'}
            </span>
            <span className="st-actions">
              {u.banned ? (
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => apply(() => usersApi.unban(u.id), `${u.email} can sign in again.`)}
                >
                  unban
                </button>
              ) : rights.ban && banning !== u.id ? (
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    setBanning(u.id);
                    setReason('');
                  }}
                >
                  ban
                </button>
              ) : null}
            </span>
            {banning === u.id && (
              <div className="us-ban">
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={300}
                  placeholder="Why (optional)"
                  aria-label={`Reason for banning ${u.email}`}
                />
                <button
                  type="button"
                  className="st-btn primary"
                  disabled={busy}
                  onClick={async () => {
                    await apply(() => usersApi.ban(u.id, reason), `${u.email} is banned.`);
                    setBanning(null);
                  }}
                >
                  Ban
                </button>
                <button type="button" className="st-btn" onClick={() => setBanning(null)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        );
      })}
      {users.length === 0 && <div className="empty">Nobody has signed in yet.</div>}
    </>
  );
}
