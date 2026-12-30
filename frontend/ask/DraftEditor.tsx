'use client';
// The document of a research that is not finished: the person's own text (what they pasted when they asked, or their draft as last saved), or, while
// they have none, what the agent has established so far. While the session waits the person edits it here and saves it; the main agent reads the saved
// draft before the next round and builds the report on it (analyze/research/loop.ts: draftMessage). The agent never changes it: what it has to add
// arrives as a proposed block, which the person accepts or rejects.
//
// The editor is Tiptap. What is saved stays plain text ("## " headings, "- " lines, **bold**, "[w26]"): draftDoc.ts converts both ways.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  EditorContent,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  nodeInputRule,
  nodePasteRule,
  useEditor,
  type Editor,
  type ReactNodeViewProps,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { Research, ResearchSession } from '../../api/schemas';
import { researchApi } from '../lib/browserApi';
import type { Changes } from '../lib/changes';
import { AnswerText } from './AnswerText';
import { docToText, sectionProposals, sectionRange, textToDoc, tidyDraft, type Proposal } from './draftDoc';
import { choiceOf, openLeads } from './research';

const MAX = 20_000; // RESEARCH.draftMaxChars (analyze/config.ts)
const ASK_MAX = 500; // the longest question an agent can be sent with (api/research/schemas.ts: ResearchCheckBody)

// A source of the run as the editor shows it: in the list to insert one, and in the card a chip opens.
type Source = { key: string; where: string; title: string; body: string; url: string | null; talk: boolean };
type Found = ResearchSession['evidence'];

function sourcesOf(found: Found[]): Source[] {
  const out = new Map<string, Source>();
  for (const f of found) {
    for (const i of f.items)
      out.set(i.key, { key: i.key, where: i.source, title: i.title ?? '', body: i.summary, url: i.url, talk: false });
    for (const w of f.web)
      out.set(w.key, { key: w.key, where: host(w.url), title: w.title, body: w.description, url: w.url, talk: false });
    for (const t of f.talk)
      out.set(t.key, { key: t.key, where: t.source, title: t.title ?? '', body: t.text, url: t.url, talk: true });
  }
  return [...out.values()];
}
function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// What the parts of the editor that Tiptap owns (the chip, the list of sources, a proposed block) need from the page. Tiptap builds them once, so they
// read it through a ref that always holds the latest.
type Live = {
  sources: Source[];
  onList: (list: SourceList | null) => void;
  listKey: (event: KeyboardEvent) => boolean;
};
type SourceList = { items: Source[]; index: number; left: number; top: number; pick: (s: Source) => void };

// "[w26]" in the text: one chip, which cannot be half edited. Typing or pasting "[w26]" makes one; "@" or "[" opens the list of the run's sources.
const Citation = Node.create<{ live: () => Live }>({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  addOptions: () => ({ live: () => ({ sources: [], onList: () => {}, listKey: () => false }) }),
  addAttributes: () => ({ key: { default: '' } }),
  parseHTML: () => [
    { tag: 'span[data-cite]', getAttrs: (el) => ({ key: (el as HTMLElement).getAttribute('data-cite') }) },
  ],
  renderHTML: ({ node }) => ['span', { 'data-cite': String(node.attrs.key) }, String(node.attrs.key)],
  renderText: ({ node }) => `[${String(node.attrs.key)}]`,
  addNodeView() {
    return ({ node }) => {
      const key = String(node.attrs.key);
      const dom = document.createElement('span');
      dom.dataset.cite = key;
      dom.textContent = key;
      const known = this.options.live().sources.some((s) => s.key === key);
      dom.className = `st-chip${key.startsWith('d') ? ' talk' : ''}${known ? '' : ' unknown'}`;
      return { dom };
    };
  },
  addInputRules() {
    return [nodeInputRule({ find: /\[([ncptxwd]\d+)\]$/, type: this.type, getAttributes: (m) => ({ key: m[1] }) })];
  },
  addPasteRules() {
    return [nodePasteRule({ find: /\[([ncptxwd]\d+)\]/g, type: this.type, getAttributes: (m) => ({ key: m[1] }) })];
  },
  addProseMirrorPlugins() {
    const live = this.options.live;
    const show = (p: SuggestionProps<Source, Source>) => {
      const rect = p.clientRect?.();
      live().onList(
        rect && p.items.length
          ? { items: p.items, index: 0, left: rect.left, top: rect.bottom + 4, pick: (s) => p.command(s) }
          : null,
      );
    };
    return ['@', '['].map((char, i) =>
      Suggestion<Source, Source>({
        editor: this.editor,
        char,
        pluginKey: new PluginKey(`cite-list-${i}`),
        allowedPrefixes: null,
        items: ({ query }) => {
          const q = query.toLowerCase();
          return live()
            .sources.filter((s) => `${s.key} ${s.where} ${s.title} ${s.body.slice(0, 200)}`.toLowerCase().includes(q))
            .slice(0, 8);
        },
        command: ({ editor, range, props }) => {
          editor
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: 'citation', attrs: { key: props.key } },
              { type: 'text', text: ' ' },
            ])
            .run();
        },
        render: () => ({
          onStart: show,
          onUpdate: show,
          onExit: () => live().onList(null),
          onKeyDown: ({ event }) => live().listKey(event),
        }),
      }),
    );
  },
});

// What a proposed block needs to draw itself and to act.
type ProposalActions = {
  run: Research;
  extra: Found;
  busy: boolean;
  accept: (id: string) => void;
  reject: (id: string) => void;
};
const ProposalContext = createContext<ProposalActions | null>(null);

function ProposalView({ node }: ReactNodeViewProps) {
  const ctx = useContext(ProposalContext);
  const { id, kind, title, text } = node.attrs as Proposal;
  return (
    <NodeViewWrapper className="st-prop" contentEditable={false}>
      <p className="st-prop-head">
        <span className="st-prop-tag">Proposed</span>{' '}
        {kind === 'check' ? `An agent you sent: ${title}` : `The agent’s version of “${title}”`}
      </p>
      <div className="st-prop-body">{ctx && <AnswerText text={text} run={ctx.run} extra={ctx.extra} />}</div>
      {ctx && (
        <p className="st-prop-buttons">
          <button type="button" className="st-btn" disabled={ctx.busy} onClick={() => ctx.accept(id)}>
            Accept
          </button>
          <button type="button" className="link" disabled={ctx.busy} onClick={() => ctx.reject(id)}>
            Reject
          </button>
          <span className="muted">
            {kind === 'check'
              ? 'Accept puts it in your draft and tells the main agent.'
              : 'Accept replaces your section with this one.'}
          </span>
        </p>
      )}
    </NodeViewWrapper>
  );
}

// A proposed block inside the document. It is never saved (draftDoc.ts: docToText leaves it out).
const ProposalNode = Node.create({
  name: 'proposal',
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes: () => ({
    id: { default: '' },
    kind: { default: 'check' },
    title: { default: '' },
    text: { default: '' },
  }),
  renderHTML: () => ['div', { 'data-proposal': '' }],
  addNodeView: () => ReactNodeViewRenderer(ProposalView),
});

// The top blocks of the live document: where each starts, and its heading if it is one.
function topBlocks(editor: Editor) {
  const out: { pos: number; end: number; id: string | null; heading: { level: number; text: string } | null }[] = [];
  editor.state.doc.forEach((node, pos) => {
    out.push({
      pos,
      end: pos + node.nodeSize,
      id: node.type.name === 'proposal' ? String(node.attrs.id) : null,
      heading: node.type.name === 'heading' ? { level: Number(node.attrs.level), text: node.textContent } : null,
    });
  });
  return out;
}

// Make the proposed blocks in the document the ones wanted: take out those that are gone, put in the new ones (a section's after the person's section
// of the same name, anything else at the end). The person's own text is not touched, and none of this can be undone with Ctrl+Z.
function syncProposals(editor: Editor, wanted: Proposal[]) {
  const gone = topBlocks(editor).filter((b) => b.id !== null && !wanted.some((w) => w.id === b.id));
  if (gone.length) {
    let tr = editor.state.tr;
    for (const b of gone.reverse()) tr = tr.delete(b.pos, b.end);
    editor.view.dispatch(tr.setMeta('addToHistory', false));
  }
  for (const w of wanted) {
    const blocks = topBlocks(editor);
    if (blocks.some((b) => b.id === w.id)) continue;
    const range =
      w.kind === 'section'
        ? sectionRange(
            blocks.map((b) => b.heading),
            w.title,
          )
        : null;
    const pos = range ? blocks[range.to - 1]!.end : editor.state.doc.content.size;
    const node = editor.schema.nodes.proposal!.create(w);
    editor.view.dispatch(editor.state.tr.insert(pos, node).setMeta('addToHistory', false));
  }
}

const decidedKey = (run: number) => `research.proposals.${run}`;
function readDecided(run: number): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(decidedKey(run)) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// What an agent is sent to do with the text the person selected.
const ASKS = [
  { id: 'check', label: 'Check this', ask: 'Check whether this is right, and find the original source' },
  { id: 'deeper', label: 'Go deeper', ask: 'Find out more about this' },
  { id: 'source', label: 'Find a source', ask: 'Find a source that supports or refutes this' },
] as const;

export function DraftEditor({
  run,
  soFar,
  changes,
  onChange,
}: {
  run: Research;
  soFar: string | null; // what the agent has established so far, shown while the person has no draft of their own
  changes: Changes;
  onChange: (run: Research) => void;
}) {
  const session = run.session;
  const mine = session?.draft ?? null;
  const stored = useMemo(() => tidyDraft(mine ?? soFar ?? ''), [mine, soFar]);
  const canEdit = run.status === 'waiting' && !!session?.mayAct;

  const [text, setText] = useState(stored); // the document as text, as it is in the editor now
  const [busy, setBusy] = useState(false);
  const [decided, setDecided] = useState<string[]>(() => readDecided(run.id)); // the agent's sections the person accepted or rejected (kept in this browser)
  const [list, setList] = useState<SourceList | null>(null); // the list of sources open under the cursor
  const [card, setCard] = useState<{ source: Source | null; key: string; left: number; top: number } | null>(null);
  const [picked, setPicked] = useState<{ text: string; left: number; top: number } | null>(null); // the selected text and where its menu goes
  const base = useRef(stored);
  const box = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);

  const decide = (id: string) =>
    setDecided((now) => {
      const next = [...now, id];
      try {
        localStorage.setItem(decidedKey(run.id), JSON.stringify(next.slice(-200)));
      } catch {
        // a browser that keeps nothing: the block comes back after a reload
      }
      return next;
    });

  const checks = useMemo(() => session?.checks ?? [], [session]);
  const extra = useMemo<Found>(
    () => ({
      items: checks.flatMap((c) => c.found.items),
      web: checks.flatMap((c) => c.found.web),
      talk: checks.flatMap((c) => c.found.talk),
    }),
    [checks],
  );
  const sources = useMemo(() => sourcesOf(session ? [session.evidence, extra] : [extra]), [session, extra]);

  // What is proposed: what each agent the person sent has found and they have not decided on, and, when the person has their own draft, the sections
  // of the agent's working draft that a round newer than their last save wrote differently.
  const proposals = useMemo<Proposal[]>(() => {
    if (!canEdit || !session) return [];
    const found = checks
      .filter((c) => c.status === 'done' && c.decision === null && c.findings)
      .map((c) => ({
        id: `c${c.id}`,
        kind: 'check' as const,
        title: c.question ?? session.leads.find((l) => l.id === c.lead)?.text ?? 'a lead',
        text: c.findings!,
      }));
    const saved = session.commands.filter((c) => c.kind === 'draft').at(-1)?.createdAt;
    const interim = run.steps.findLast((s) => s.kind === 'interim');
    const newer = mine !== null && soFar && interim && (!saved || interim.at > saved);
    return [...(newer ? sectionProposals(soFar, mine, run.round, new Set(decided)) : []), ...found];
  }, [canEdit, session, checks, run.steps, run.round, mine, soFar, decided]);
  const proposalsKey = proposals.map((p) => p.id).join(' ');

  const live = useRef<Live>({ sources, onList: () => {}, listKey: () => false });
  const listRef = useRef<SourceList | null>(null);
  useEffect(() => {
    const put = (next: SourceList | null) => {
      listRef.current = next;
      setList(next);
    };
    live.current = {
      sources,
      onList: put,
      // The arrows move in the list, Enter or Tab takes the source, Escape closes it.
      listKey: (event) => {
        const now = listRef.current;
        if (!now) return false;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const step = event.key === 'ArrowDown' ? 1 : now.items.length - 1;
          put({ ...now, index: (now.index + step) % now.items.length });
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          now.pick(now.items[now.index]!);
          return true;
        }
        if (event.key === 'Escape') {
          put(null);
          return true;
        }
        return false;
      },
    };
  }, [sources]);

  const extensions = useMemo(
    () => [
      // Only what the saved text can hold: headings, paragraphs with line breaks, "- " lists and bold.
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        italic: false,
        strike: false,
        underline: false,
        link: false,
        orderedList: false,
      }),
      // eslint-disable-next-line react-hooks/refs -- the function is called by Tiptap on a key or a click, never while the page is drawn
      Citation.configure({ live: () => live.current }),
      ProposalNode,
    ],
    [],
  );
  const editor = useEditor({
    extensions,
    content: textToDoc(stored),
    editable: canEdit,
    immediatelyRender: false, // the page is first drawn on the server, where there is no editor
    editorProps: {
      attributes: { class: 'st-doc-text', 'aria-label': 'Draft', spellcheck: 'true' },
      // Text pasted from elsewhere that is written the way the draft is saved ("## ", "- ", **bold**, [w26]) comes in as headings, lists and chips.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        const plain = data?.getData('text/plain') ?? '';
        if (!editorRef.current || data?.getData('text/html') || !/(^|\n)(#{1,3} |- )|\*\*\S/.test(plain)) return false;
        return editorRef.current.commands.insertContent(textToDoc(plain).content ?? []);
      },
    },
    onUpdate: ({ editor: e }) => setText(docToText(e.getJSON())),
    onSelectionUpdate: ({ editor: e }) => {
      const { from, to, empty } = e.state.selection;
      const words = empty ? '' : e.state.doc.textBetween(from, to, ' ').trim();
      const frame = box.current?.getBoundingClientRect();
      if (!e.isEditable || words.length < 8 || !frame) return setPicked(null);
      const at = e.view.coordsAtPos(from);
      setPicked({ text: words, left: Math.max(0, at.left - frame.left), top: at.top - frame.top - 38 });
    },
    onBlur: () => setPicked(null),
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);
  useEffect(() => {
    editor?.setEditable(canEdit && !busy);
  }, [editor, canEdit, busy]);

  // What is stored changed (a round ended, or it was saved from another window): take it, unless the person has typed something they have not saved.
  useEffect(() => {
    if (!editor) return;
    const now = docToText(editor.getJSON());
    if (now === base.current && now !== stored) {
      editor.commands.setContent(textToDoc(stored), { emitUpdate: false });
      setText(stored);
    }
    base.current = stored;
  }, [editor, stored]);
  // After that, so that a document just replaced gets its proposed blocks back.
  useEffect(() => {
    if (editor) syncProposals(editor, proposals);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `proposals` is rebuilt at every poll; its ids say whether it changed
  }, [editor, proposalsKey, stored]);

  const unsaved = text !== stored;
  const reload = async () => onChange(await researchApi.run(run.id));
  async function act(change: () => Promise<unknown>, said?: string): Promise<boolean> {
    setBusy(true);
    try {
      if ((await changes.run(change)) === undefined) return false;
      await reload();
      if (said) changes.say(said);
      return true;
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    act(
      () => researchApi.command(run.id, { kind: 'draft', text: text.trim() }),
      'Draft saved. The agent reads it before the next round.',
    );
  function undo() {
    if (!editor) return;
    editor.commands.setContent(textToDoc(stored), { emitUpdate: false });
    setText(stored);
    syncProposals(editor, proposals);
  }

  // Accept: the proposed text takes the place of the block (for a section, of the person's section of the same name too). It is then theirs to edit,
  // and it is saved with the draft. What an agent they sent found is also given to the main agent.
  async function accept(id: string) {
    const p = proposals.find((x) => x.id === id);
    if (!editor || !p) return;
    if (
      p.kind === 'check' &&
      !(await changes.run(() => researchApi.decide(run.id, Number(id.slice(1)), 'use', 'agent')))
    )
      return;
    const blocks = topBlocks(editor);
    const own = blocks.find((b) => b.id === id);
    if (own) {
      const range =
        p.kind === 'section'
          ? sectionRange(
              blocks.map((b) => b.heading),
              p.title,
            )
          : null;
      const from = range ? blocks[range.from]!.pos : own.pos;
      editor
        .chain()
        .insertContentAt({ from, to: own.end }, textToDoc(p.text).content ?? [])
        .run();
    }
    if (p.kind === 'section') decide(id);
    else {
      await reload();
      changes.say('It is in your draft. Save the draft to keep it.');
    }
  }
  async function reject(id: string) {
    if (id.startsWith('c')) await act(() => researchApi.decide(run.id, Number(id.slice(1)), 'discard'));
    else decide(id);
  }

  async function send(ask: string) {
    if (!picked) return;
    const room = ASK_MAX - ask.length - 6;
    const words = picked.text.length > room ? `${picked.text.slice(0, room - 1)}…` : picked.text;
    setPicked(null);
    await act(
      () => researchApi.dispatch(run.id, `${ask}: "${words}"`),
      'An agent is on it. What it finds arrives in the draft as a proposed block.',
    );
  }

  // A chip says what its source is when the pointer is on it, and opens the source's card on a click.
  function overChip(e: React.MouseEvent) {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-cite]');
    if (!chip || chip.title) return;
    const s = sources.find((x) => x.key === chip.dataset.cite);
    chip.title = s
      ? `${s.talk ? 'What a person wrote, not a fact. ' : ''}${s.where}: ${(s.title || s.body).slice(0, 160)}`
      : 'The run has no source with this mark: it is taken out of the report.';
  }
  function clickChip(e: React.MouseEvent) {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-cite]');
    const frame = box.current?.getBoundingClientRect();
    if (!chip || !frame) return setCard(null);
    const at = chip.getBoundingClientRect();
    const key = chip.dataset.cite ?? '';
    setCard({
      key,
      source: sources.find((x) => x.key === key) ?? null,
      left: Math.max(0, Math.min(at.left - frame.left, frame.width - 380)),
      top: at.bottom - frame.top + 6,
    });
  }

  const working = checks.filter((c) => c.status === 'queued' || c.status === 'working');
  const leads = session && canEdit ? openLeads(run, session) : [];
  const actions = useMemo<ProposalActions>(
    () => ({ run, extra, busy, accept: (id) => void accept(id), reject: (id) => void reject(id) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- accept and reject read the latest state when they are called
    [run, extra, busy, proposalsKey],
  );

  if (!stored && !canEdit) return <p className="muted st-hint">The draft appears here when the first round ends.</p>;

  return (
    <div className="st-doc" ref={box}>
      <p className="muted st-hint">
        {!canEdit
          ? `${mine !== null ? 'Your draft.' : 'What the agent has established so far.'} It can be edited when the agent stops and waits for you.`
          : mine !== null
            ? 'Your draft. The agent reads it before the next round and builds the report on it; it never changes it.'
            : stored
              ? 'What the agent has established so far. Edit it and save to make it your draft: the agent then reads it before the next round and builds the report on it.'
              : 'Write or paste your own text here and save it: the agent reads it before the next round and builds the report on it.'}
        {canEdit && ' Type @ to cite a source. Select text to send an agent after it.'}
      </p>

      <ProposalContext.Provider value={actions}>
        <div className="st-doc-page" onMouseOver={overChip} onClick={clickChip}>
          <EditorContent editor={editor} />
        </div>
      </ProposalContext.Provider>

      {picked && canEdit && (
        <div
          className="st-doc-menu"
          style={{ left: picked.left, top: picked.top }}
          role="toolbar"
          aria-label="Send an agent"
        >
          {ASKS.map((a) => (
            <button
              key={a.id}
              type="button"
              disabled={busy}
              onMouseDown={(e) => e.preventDefault() /* keep the selection */}
              onClick={() => void send(a.ask)}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}

      {list && (
        <ul
          className="st-doc-list"
          style={{ left: list.left, top: list.top }}
          role="listbox"
          aria-label="Sources of this run"
        >
          {list.items.map((s, i) => (
            <li key={s.key} role="option" aria-selected={i === list.index}>
              <button
                type="button"
                className={i === list.index ? 'on' : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => list.pick(s)}
              >
                <span className={`st-chip${s.talk ? ' talk' : ''}`}>{s.key}</span>
                <span className="st-doc-list-text">
                  {s.title || s.body.slice(0, 90)} <span className="muted">· {s.where}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {card && (
        <aside className="st-doc-card" style={{ left: card.left, top: card.top }}>
          <button type="button" className="link st-doc-card-close" onClick={() => setCard(null)}>
            Close
          </button>
          {card.source ? (
            <>
              <p className="st-doc-card-head">
                <span className={`st-chip${card.source.talk ? ' talk' : ''}`}>{card.key}</span> {card.source.where}
                {card.source.talk && <span className="warn"> · what a person wrote, not a fact</span>}
              </p>
              {card.source.title && <p className="st-doc-card-title">{card.source.title}</p>}
              <p className="st-doc-card-body">{card.source.body.slice(0, 600)}</p>
              {card.source.url && (
                <a href={card.source.url} target="_blank" rel="noreferrer">
                  Open the source ↗
                </a>
              )}
            </>
          ) : (
            <p className="st-doc-card-body">
              The run has no source marked [{card.key}]. A mark like this is taken out when the report is written.
            </p>
          )}
        </aside>
      )}

      {working.map((c) => (
        <p key={c.id} className="st-doc-working muted">
          An agent is working: {c.question ?? session?.leads.find((l) => l.id === c.lead)?.text ?? 'a lead'}
        </p>
      ))}

      {leads.length > 0 && session && (
        <section className="st-doc-leads" aria-label="Open leads">
          <h3 className="st-sub">Open leads · {leads.length}</h3>
          <p className="muted st-hint">
            What the agent saw and could not check. The next round follows each one unless you drop it; a dropped lead
            stays out of the report.
          </p>
          {leads.map((l) => {
            const dropped = choiceOf(session, l.id) === 'drop';
            const choose = (choice: 'follow' | 'drop') =>
              void act(() => researchApi.command(run.id, { kind: 'lead_choice', lead: l.id, choice }));
            return (
              <div key={l.id} className={`st-doc-lead${dropped ? ' dropped' : ''}`}>
                <div>
                  <p>{l.text}</p>
                  {l.matters && <p className="muted st-hint">{l.matters}</p>}
                </div>
                <span className="st-doc-choice">
                  <button type="button" aria-pressed={!dropped} disabled={busy} onClick={() => choose('follow')}>
                    Follow
                  </button>
                  <button type="button" aria-pressed={dropped} disabled={busy} onClick={() => choose('drop')}>
                    Drop
                  </button>
                </span>
              </div>
            );
          })}
        </section>
      )}

      {canEdit && (
        <p className="st-doc-save">
          <button
            type="button"
            className="st-btn"
            disabled={busy || !unsaved || text.length > MAX}
            onClick={() => void save()}
          >
            {busy ? 'Working…' : unsaved ? 'Save my draft' : 'Saved'}
          </button>
          {unsaved && (
            <button type="button" className="link" disabled={busy} onClick={undo}>
              Undo my changes
            </button>
          )}
          {text.length > MAX * 0.9 && (
            <span className={text.length > MAX ? 'warn' : 'muted'}>
              {text.length.toLocaleString('en')} of {MAX.toLocaleString('en')} characters
            </span>
          )}
        </p>
      )}
    </div>
  );
}
