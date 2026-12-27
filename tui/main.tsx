// The terminal reader: the reading API's lists, one screen each, with eye-of-sauron's keys. Run: pnpm tui (the API must be up: pnpm api:dev).
// Every screen is a list of rows (rows.ts) loaded from the API (views.ts); Enter opens a row's page. What a key does is in state.ts; this file
// draws the state and loads what it asks for. What is read is kept on this machine (local.ts).
import 'dotenv/config';
import { Box, render, Text, useApp, useInput, useWindowSize } from 'ink';
import { useEffect, useRef, useState } from 'react';
import { WEEKLY_TOPICS } from '../analyze/config';
import type { WebSearchResponse } from '../api/schemas';
import { cardHtml } from './card';
import {
  copyToClipboard,
  editCard,
  forgetLogin,
  loadFormat,
  loadKept,
  loadLogin,
  loadMarks,
  openInBrowser,
  renderCard,
  saveFormat,
  saveKept,
  saveLogin,
  saveMarks,
  saveToMinutes,
  writeExport,
} from './local';
import type { Row, Tone, View } from './rows';
import {
  derive,
  drawn,
  formatName,
  found,
  initialState,
  press,
  requestKey,
  said,
  TABS,
  tabOf,
  type Effects,
  type State,
} from './state';
import { signIn, signOut } from './login';
import type { ReaderAction } from '../api/schemas';
import { apiGet, apiRecord, load, whereFrom, whoAmI, type Get } from './views';

const TONE: Record<Tone, { color?: string; bold?: boolean }> = {
  title: { bold: true },
  label: { bold: true },
  dim: { color: 'gray' },
  warm: { color: '#ffaf5f' },
};

function App({ get, record }: { get: Get; record: (actions: ReaderAction[]) => void }) {
  const { exit, suspendTerminal } = useApp();
  const size = useWindowSize();
  // Several keys can arrive before a redraw (a held arrow, a paste), and each must see what the one before did: the handlers read and
  // write `live`, the newest state, and the screen draws `state`.
  const [state, setState] = useState<State>(() => initialState(loadMarks(), loadKept(), loadFormat()));
  const live = useRef(state);
  const set = (next: State) => {
    live.current = next;
    setState(next);
  };

  // Who is signed in: asked once. Until the answer comes, and when nobody is, the keys that need a person say so.
  const [person, setPerson] = useState<string | null>(null);
  useEffect(() => void whoAmI(get).then(setPerson), [get]);

  const effects: Effects = {
    open: openInBrowser,
    save: (text) => saveToMinutes(text),
    copy: (text) => copyToClipboard(text),
    write: (name, text) => writeExport(name, text),
    // The drawing runs beside the screen; its answer lands on the bottom line when it comes, whatever is on screen by then.
    image: (name, html) =>
      void renderCard(name, html).then(
        (status) => set(drawn(live.current, status)),
        (err: unknown) => set(drawn(live.current, said(err))),
      ),
    // The editor takes the terminal (Ink gives it up and redraws after); then the drawing goes as with `image`.
    edit: (name, card) => {
      let edited = card;
      void suspendTerminal(async () => void (edited = await editCard(card, name)))
        .then(() => {
          set({ ...live.current, status: `Drawing ${name}… (a few seconds)` });
          return renderCard(name, cardHtml(edited));
        })
        .then(
          (status) => set(drawn(live.current, status)),
          (err: unknown) => set(drawn(live.current, said(err))),
        );
    },
    // The search runs beside the screen, as the drawing does: its results, or why there are none, land on the search's own screen.
    search: (query) =>
      void get<WebSearchResponse>(`/web-search?q=${encodeURIComponent(query)}`).then(
        (answer) => set(found(live.current, query, answer.results)),
        (err: unknown) => set(found(live.current, query, said(err))),
      ),
    storeMarks: saveMarks,
    storeKept: saveKept,
    storeFormat: saveFormat,
    person,
    record,
    quit: exit,
    today: () => new Date().toISOString().slice(0, 10),
    topics: Object.keys(WEEKLY_TOPICS),
  };
  useInput((input, key) => set(press(live.current, input, key, size, effects)));

  const key = requestKey(state);
  useEffect(() => {
    const view = JSON.parse(key.slice(0, key.lastIndexOf('#'))) as View;
    // An answer that comes after the person has moved on is kept all the same: the screen shows it only if its key is the one asked now.
    load(view, get).then(
      (data) => set({ ...live.current, result: { key, data } }),
      (err: unknown) =>
        set({ ...live.current, result: { key, error: err instanceof Error ? err.message : String(err) } }),
    );
  }, [key, get]);

  const d = derive(state, size);
  const { mode, prompt, search } = state;
  const heading = search
    ? `Search results for: ${search.query}`
    : d.loading
      ? 'Loading…'
      : d.error
        ? ''
        : `${d.data?.heading ?? ''}${d.read ? ` · ${d.read} read${state.hideRead ? ' (hidden)' : ''}` : ''}${state.kept.length ? ` · ${state.kept.length} marked` : ''}${d.row?.section && mode === 'list' ? ` · ${d.row.section}${d.row.block ? ` · ${d.row.block}` : ''}` : ''}`;

  let bottom: string;
  if (prompt) bottom = `Enter filter keyword: ${prompt.text}█`;
  else if (mode === 'quit') bottom = 'Quit? (y/n)';
  else if (mode === 'clear') bottom = `Clear the ${state.kept.length} marked? (y/n)`;
  else if (state.status) bottom = state.status;
  else if (mode === 'search') bottom = '^/v: Navigate | Enter/O: Open in Browser | S: Save to Minutes | ESC: Back';
  else if (mode === 'detail')
    bottom = d.row?.keep
      ? 'ESC: Back | O: Open | M: Mark | Y: Copy | W: Write .md | I: Image (Shift+I: edit first) | S: Minutes | x: Read | <>: Previous/next | ^/v: Scroll'
      : 'ESC: Back | O: Open in Browser | I: Image (Shift+I: edit first) | x: Read | S: Minutes | <>: Previous/next | ^/v: Scroll';
  else if (mode === 'marked')
    bottom = `ESC: Back | A: Write all | W: Weekly only | D: Daily only | Y: Copy all | X: Clear | Shift+F: ${formatName(state.format)}`;
  else if (mode === 'brief' && d.cites.length > 0)
    bottom = 'ESC/Backspace: Back to list | ^/v: Scroll | 1-9: Open a source';
  else if (mode !== 'list') bottom = 'ESC/Backspace: Back to list | ^/v: Scroll';
  else
    bottom = `^/v: Navigate (${d.position}/${d.items}) | <>: Page (${d.page + 1}/${d.pages}) | Enter: Details | ${d.row?.section ? '[ ]: Section | ' : ''}, .: ${'days' in d.view ? 'Period' : 'Earlier/later'} | H: Help`;

  const first = d.page * d.pageSize;
  const pageOfLines = d.lines.slice(d.scroll, d.scroll + d.pageSize).map((line, i) => (
    <Box key={i} height={1} flexShrink={0}>
      <Text wrap="truncate-end" {...(line.tone ? TONE[line.tone] : {})}>
        {line.text || ' '}
      </Text>
    </Box>
  ));
  return (
    <Box flexDirection="column" width={size.columns} height={Math.max(4, size.rows - 1)}>
      <Box height={1} flexShrink={0}>
        {TABS.map((t, i) => (
          <Text key={t.name} inverse={i === tabOf(d.view)} dimColor={i !== tabOf(d.view)}>
            {` ${i + 1} ${t.name} `}
          </Text>
        ))}
      </Box>
      <Box height={1} flexShrink={0}>
        <Text wrap="truncate-end" bold>
          {heading || ' '}
        </Text>
      </Box>
      <Box flexDirection="column" height={d.pageSize} flexShrink={0} overflow="hidden">
        {mode === 'help' ? (
          pageOfLines
        ) : search ? (
          search.error ? (
            <Text color="redBright">{search.error}</Text>
          ) : !search.results ? (
            <Text dimColor>Searching…</Text>
          ) : search.results.length === 0 ? (
            <Text dimColor>No results.</Text>
          ) : (
            // The window follows the cursor when the results are more than the screen holds.
            search.results
              .map((r, i) => (
                <Box key={i} height={1} flexShrink={0}>
                  <Text
                    wrap="truncate-end"
                    backgroundColor={i === search.at ? 'blue' : undefined}
                    bold={i === search.at}
                  >
                    {`  [${r.host}] ${r.title}`}
                  </Text>
                </Box>
              ))
              .slice(Math.max(0, search.at - d.pageSize + 1), Math.max(0, search.at - d.pageSize + 1) + d.pageSize)
          )
        ) : d.loading ? null : d.error ? (
          <Text color="redBright">{d.error}</Text>
        ) : mode === 'list' || mode === 'quit' ? (
          d.list.length === 0 ? (
            <Text dimColor>
              {state.hideRead && d.read ? 'Everything here is read (R shows it again).' : 'Nothing here.'}
            </Text>
          ) : (
            d.list
              .slice(first, first + d.pageSize)
              .map((r, i) => (
                <ListRow
                  key={`${r.id}/${first + i}`}
                  row={r}
                  selected={first + i === d.at}
                  read={!!r.id && state.marks.has(r.id)}
                  kept={!!r.keep && d.keptIds.has(r.keep.id)}
                  width={size.columns}
                />
              ))
          )
        ) : (
          pageOfLines
        )}
      </Box>
      <Box height={1} flexShrink={0}>
        <Text wrap="truncate-end" color={mode === 'quit' || mode === 'clear' || prompt ? 'yellow' : undefined}>
          {bottom}
        </Text>
      </Box>
    </Box>
  );
}

// One line: [x] when read, * when marked for the export, the tag and the importance in the group's colour, the title (cut to what fits), then the source and the date.
function ListRow({
  row,
  selected,
  read,
  kept,
  width,
}: {
  row: Row;
  selected: boolean;
  read: boolean;
  kept: boolean;
  width: number;
}) {
  const lead = `${row.id ? (read ? '[x]' : '[ ]') : ''}${row.keep ? (kept ? '*' : ' ') : row.id ? ' ' : ''}${row.part === 'more' ? '+' : ''}${row.tag}${row.score === null ? '' : ` ${row.score}`} `;
  const tail = [row.source, row.date].filter(Boolean).join(' | ');
  const room = width - 1 - lead.length - (tail ? tail.length + 3 : 0);
  const title = row.title.length > room && room > 20 ? `${row.title.slice(0, room - 1)}…` : row.title;
  return (
    <Box height={1} flexShrink={0}>
      <Text wrap="truncate-end" backgroundColor={selected ? 'blue' : undefined}>
        <Text color={row.color} bold={selected} dimColor={row.part === 'more' && !selected}>
          {lead}
        </Text>
        <Text dimColor={read && !selected} color={row.gap ? row.color : undefined} bold={row.gap}>
          {title}
          {tail ? ` | ${tail}` : ''}
        </Text>
      </Text>
    </Box>
  );
}

// pnpm tui login <site> and pnpm tui logout: the sign-in of this terminal (login.ts). They print and end; anything else is the reader.
async function command(name: string, arg: string | undefined): Promise<number> {
  const say = (line: string) => console.log(line);
  if (name === 'login') {
    const session = await signIn(arg, {
      fetch,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      say,
      open: (url) => {
        try {
          openInBrowser(url);
        } catch {
          // no browser to open here: the address is printed
        }
      },
    });
    saveLogin(session);
    say(`Signed in to ${session.site} as ${session.email} (${session.role}). pnpm tui now reads from there.`);
    return 0;
  }
  if (name === 'logout') {
    const login = loadLogin();
    if (!login) return (say('This terminal is not signed in.'), 0);
    const ended = await signOut(login, { fetch });
    forgetLogin();
    say(
      ended
        ? `Signed out of ${login.site}.`
        : `The sign-in is forgotten here, but ${login.site} could not be told to end it: it ends by itself after a week without use.`,
    );
    return 0;
  }
  say(
    'Usage: pnpm tui            the reader\n       pnpm tui login <site>   sign this terminal in to the site\n       pnpm tui logout',
  );
  return 1;
}

const [name, arg] = process.argv.slice(2);
if (name) {
  try {
    process.exit(await command(name, arg));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('The TUI needs a terminal: run `pnpm tui` in one.');
  process.exit(1);
}
const where = whereFrom(process.env, loadLogin());
await render(<App get={apiGet(where)} record={apiRecord(where)} />, { alternateScreen: true }).waitUntilExit();
