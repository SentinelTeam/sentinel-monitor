'use client';
// The lists: what is in each, edit one by replacing its members, or start a new one. A list is only a name that accounts carry.
import { useState } from 'react';
import * as f from '../lib/format';
import { twitterApi } from '../lib/browserApi';
import type { Change, Say } from './TwitterSettings';
import { everyLabel, listNameOf, type List } from './twitter';

type Editing = { name: string; isNew: boolean; text: string } | null;

const BY_TIER = [900, 3600, 21_600]; // what a list's tier means, for the label (the starting interval of each tier)

export function ListsView({ lists, change, busy, fail }: { lists: List[]; change: Change; busy: boolean; fail: Say }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [newName, setNewName] = useState('');

  function save() {
    if (!editing) return;
    const name = editing.isNew ? listNameOf(newName) : editing.name;
    if (!name) return fail('Give the list a name.');
    if (editing.isNew && lists.some((l) => l.name === name))
      return fail(`There is already a list called ${name}: edit that one.`);
    return change(async () => {
      const r = await twitterApi.replaceList(name, editing.text);
      setEditing(null);
      setNewName('');
      return [
        `${name} saved.`,
        r.added.length && `${f.num(r.added.length)} new, followed from now on.`,
        r.joined.length && `${f.num(r.joined.length)} joined.`,
        r.left.length && `${f.num(r.left.length)} left (still followed).`,
        !r.added.length && !r.joined.length && !r.left.length && 'Nothing changed.',
      ]
        .filter(Boolean)
        .join(' ');
    });
  }

  function remove(l: List) {
    if (
      !window.confirm(`Delete the list ${l.name}? Its ${f.plural(l.count, 'account')} stay followed, without the list.`)
    )
      return;
    return change(async () => {
      await twitterApi.deleteList(l.name);
      if (editing?.name === l.name) setEditing(null);
      return `Deleted the list ${l.name}. Its accounts are still followed.`;
    });
  }

  return (
    <>
      <div className="st-grid st-lhead" aria-hidden="true">
        <span>List</span>
        <span>Accounts</span>
        <span>Checked</span>
        <span />
      </div>
      {lists.map((l) => (
        <div key={l.name} className="st-lrow">
          <div className="st-grid st-lline">
            <span className="st-name">{l.name}</span>
            <span className="mono">{f.num(l.count)}</span>
            <span className="muted">{everyLabel(BY_TIER[l.tier]!)}, or less</span>
            <span className="st-actions">
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() => setEditing({ name: l.name, isNew: false, text: l.members.join('\n') })}
              >
                edit
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => remove(l)}>
                delete
              </button>
            </span>
          </div>
          {editing && !editing.isNew && editing.name === l.name && (
            <Editor editing={editing} setEditing={setEditing} onSave={save} busy={busy} />
          )}
        </div>
      ))}

      <div className="st-lrow st-new">
        {editing?.isNew ? (
          <>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="List name, e.g. freight"
              aria-label="List name"
            />
            <Editor editing={editing} setEditing={setEditing} onSave={save} busy={busy} />
          </>
        ) : (
          <button type="button" className="link accent" onClick={() => setEditing({ name: '', isNew: true, text: '' })}>
            + New list
          </button>
        )}
      </div>
    </>
  );
}

function Editor({
  editing,
  setEditing,
  onSave,
  busy,
}: {
  editing: NonNullable<Editing>;
  setEditing: (e: Editing) => void;
  onSave: () => void;
  busy: boolean;
}) {
  return (
    <div className="st-editor">
      <textarea
        rows={Math.min(14, Math.max(4, editing.text.split('\n').length + 1))}
        value={editing.text}
        onChange={(e) => setEditing({ ...editing, text: e.target.value })}
        aria-label="Usernames, one per line"
        placeholder="One username per line"
      />
      <p className="muted st-hint">
        The list will hold exactly these accounts. Accounts you take out stay followed; names we don't follow yet are
        added.
      </p>
      <div className="st-add-row">
        <button type="button" className="st-btn primary" onClick={onSave} disabled={busy}>
          Save list
        </button>
        <button type="button" className="st-btn" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
