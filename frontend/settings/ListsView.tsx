'use client';
// The lists: what is in each, edit one by replacing its members, or start a new one. A list is only a name that accounts carry.
import { useState } from 'react';
import * as f from '../lib/format';
import type { Say } from './TwitterSettings';
import { deleteList, listNameOf, listsOf, parseUsernames, replaceList, TIER_LABEL, type Account } from './twitter';

type Editing = { name: string; isNew: boolean; text: string } | null;

export function ListsView({ accounts, setAccounts, say }: { accounts: Account[]; setAccounts: (a: Account[]) => void; say: Say }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [newName, setNewName] = useState('');
  const lists = listsOf(accounts);

  function save() {
    if (!editing) return;
    const name = editing.isNew ? listNameOf(newName) : editing.name;
    if (!name) return say('Give the list a name.');
    if (editing.isNew && lists.some((l) => l.name === name)) return say(`There is already a list called ${name}: edit that one.`);
    const { valid, invalid } = parseUsernames(editing.text);
    if (invalid.length) return say(`Not usernames: ${invalid.join(', ')}. Nothing was changed.`);
    const r = replaceList(accounts, name, valid);
    setAccounts(r.accounts);
    setEditing(null);
    setNewName('');
    say(
      [
        `${name} now has ${f.plural(valid.length, 'account')}.`,
        r.added.length && `${f.num(r.added.length)} new, followed from now on.`,
        r.joined.length && `${f.num(r.joined.length)} joined.`,
        r.left.length && `${f.num(r.left.length)} left (still followed).`,
      ].filter(Boolean).join(' '),
    );
  }

  function remove(name: string, count: number) {
    if (!window.confirm(`Delete the list ${name}? Its ${f.plural(count, 'account')} stay followed, without the list.`)) return;
    setAccounts(deleteList(accounts, name));
    if (editing?.name === name) setEditing(null);
    say(`Deleted the list ${name}. Its accounts are still followed.`);
  }

  return (
    <>
      <div className="st-grid st-lhead" aria-hidden="true">
        <span>List</span><span>Accounts</span><span>Checked</span><span />
      </div>
      {lists.map((l) => (
        <div key={l.name} className="st-lrow">
          <div className="st-grid st-lline">
            <span className="st-name">{l.name}</span>
            <span className="mono">{f.num(l.count)}</span>
            <span className="muted">every few {TIER_LABEL[l.tier]}</span>
            <span className="st-actions">
              <button type="button" className="link" onClick={() => setEditing({ name: l.name, isNew: false, text: l.members.join('\n') })}>edit</button>
              <button type="button" className="link" onClick={() => remove(l.name, l.count)}>delete</button>
            </span>
          </div>
          {editing && !editing.isNew && editing.name === l.name && (
            <Editor editing={editing} setEditing={setEditing} onSave={save} />
          )}
        </div>
      ))}

      <div className="st-lrow st-new">
        {editing?.isNew ? (
          <>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="List name, e.g. freight" aria-label="List name" />
            <Editor editing={editing} setEditing={setEditing} onSave={save} />
          </>
        ) : (
          <button type="button" className="link accent" onClick={() => setEditing({ name: '', isNew: true, text: '' })}>+ New list</button>
        )}
      </div>
    </>
  );
}

function Editor({ editing, setEditing, onSave }: { editing: NonNullable<Editing>; setEditing: (e: Editing) => void; onSave: () => void }) {
  return (
    <div className="st-editor">
      <textarea rows={Math.min(14, Math.max(4, editing.text.split('\n').length + 1))} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} aria-label="Usernames, one per line" placeholder="One username per line" />
      <p className="muted st-hint">The list will hold exactly these accounts. Accounts you take out stay followed; names we don't follow yet are added.</p>
      <div className="st-add-row">
        <button type="button" className="st-btn primary" onClick={onSave}>Save list</button>
        <button type="button" className="st-btn" onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </div>
  );
}
