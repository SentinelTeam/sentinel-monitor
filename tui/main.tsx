// The terminal reader: the reading API's lists, one screen each, with eye-of-sauron's keys. Run: pnpm tui (the API must be up: pnpm api:dev).
// Every screen is a list of rows (rows.ts) loaded from the API (views.ts); Enter opens a row's page. What a key does is in state.ts; this file
// draws the state and loads what it asks for. What is read is kept on this machine (local.ts).
import 'dotenv/config';
import { Box, render, Text, useApp, useInput, useWindowSize } from 'ink';
import { useEffect, useRef, useState } from 'react';
import { WEEKLY_TOPICS } from '../analyze/config';
import {
  copyToClipboard,
  loadFormat,
  loadKept,
  loadMarks,
  openInBrowser,
  saveFormat,
  saveKept,
  saveMarks,
  saveToMinutes,
  writeExport,
} from './local';
import type { Row, Tone, View } from './rows';
import { derive, formatName, initialState, press, requestKey, TABS, tabOf, type Effects, type State } from './state';
import { apiGet, load } from './views';

const TONE: Record<Tone, { color?: string; bold?: boolean }> = {
  title: { bold: true },
  label: { bold: true },
  dim: { color: 'gray' },
  warm: { color: '#ffaf5f' },
};

const get = apiGet();

function App() {
  const { exit } = useApp();
  const size = useWindowSize();
  // Several keys can arrive before a redraw (a held arrow, a paste), and each must see what the one before did: the handlers read and
  // write `live`, the newest state, and the screen draws `state`.
  const [state, setState] = useState<State>(() => initialState(loadMarks(), loadKept(), loadFormat()));
  const live = useRef(state);
  const set = (next: State) => {
    live.current = next;
    setState(next);
  };

  const effects: Effects = {
    open: openInBrowser,
    save: (text) => saveToMinutes(text),
    copy: (text) => copyToClipboard(text),
    write: (name, text) => writeExport(name, text),
    storeMarks: saveMarks,
    storeKept: saveKept,
    storeFormat: saveFormat,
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
  }, [key]);

  const d = derive(state, size);
  const { mode, prompt } = state;
  const heading = d.loading
    ? 'Loading…'
    : d.error
      ? ''
      : `${d.data?.heading ?? ''}${d.read ? ` · ${d.read} read${state.hideRead ? ' (hidden)' : ''}` : ''}${state.kept.length ? ` · ${state.kept.length} marked` : ''}${d.row?.section && mode === 'list' ? ` · ${d.row.section}` : ''}`;

  let bottom: string;
  if (prompt) bottom = `Enter filter keyword: ${prompt.text}█`;
  else if (mode === 'quit') bottom = 'Quit? (y/n)';
  else if (mode === 'clear') bottom = `Clear the ${state.kept.length} marked? (y/n)`;
  else if (state.status) bottom = state.status;
  else if (mode === 'detail')
    bottom = d.row?.keep
      ? 'ESC: Back | O: Open | M: Mark | Y: Copy | W: Write .md | S: Minutes | x: Read | <>: Previous/next | ^/v: Scroll'
      : 'ESC: Back | O: Open in Browser | x: Read | S: Minutes | <>: Previous/next | ^/v: Scroll';
  else if (mode === 'marked')
    bottom = `ESC: Back | A: Write all | W: Weekly only | D: Daily only | Y: Copy all | X: Clear | Shift+F: ${formatName(state.format)}`;
  else if (mode === 'brief' && d.cites.length > 0)
    bottom = 'ESC/Backspace: Back to list | ^/v: Scroll | 1-9: Open a source';
  else if (mode !== 'list') bottom = 'ESC/Backspace: Back to list | ^/v: Scroll';
  else
    bottom = `^/v: Navigate (${d.list.length ? d.at + 1 : 0}/${d.list.length}) | <>: Page (${d.page + 1}/${d.pages}) | Enter: Details | ${d.row?.section ? '[ ]: Section | ' : ''}, .: ${'days' in d.view ? 'Period' : 'Earlier/later'} | H: Help`;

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
        <Text dimColor={read && !selected}>
          {title}
          {tail ? ` | ${tail}` : ''}
        </Text>
      </Text>
    </Box>
  );
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('The TUI needs a terminal: run `pnpm tui` in one.');
  process.exit(1);
}
await render(<App />, { alternateScreen: true }).waitUntilExit();
