// What the TUI keeps on this machine, and what it does outside the terminal: the read marks, the minutes file, the browser.
// The API stores nothing about what a person has read, so the marks are a file of this machine.
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CARD_HEIGHT, CARD_WIDTH, cardText, parseCardText, type Card } from './card';
import { parseMarked, type Marked } from '../frontend/reader/marked';
import { DEFAULT_FORMAT, isExportFormat, type ExportFormat } from '../frontend/reader/markdown';

const KEEP_DAYS = 90; // a mark older than this is dropped: its item is long out of every list

// id → the day it was marked (YYYY-MM-DD).
export type ReadMarks = Map<string, string>;

export function stateFile(name: string, env: Record<string, string | undefined> = process.env): string {
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'sentinel-monitor', name);
}
export const marksFile = (env?: Record<string, string | undefined>): string => stateFile('tui-read.json', env);

// What M marked to export, kept as the reading pages keep it in the browser (frontend/reader/marked.ts): each with its text as it was
// when marked. The pages' marks are the browser's and these are this machine's: the two lists do not meet.
export function loadKept(file = stateFile('tui-marked.json')): Marked[] {
  try {
    return parseMarked(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

export function saveKept(list: Marked[], file = stateFile('tui-marked.json')): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(list));
}

// Plain text or markdown, for the copies and the files: the choice the site has in Settings → Export.
export function loadFormat(file = stateFile('tui-format')): ExportFormat {
  try {
    const stored = readFileSync(file, 'utf8').trim();
    return isExportFormat(stored) ? stored : DEFAULT_FORMAT;
  } catch {
    return DEFAULT_FORMAT;
  }
}

export function saveFormat(format: ExportFormat, file = stateFile('tui-format')): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, format);
}

// Where W writes a .md: EXPORT_FOLDER, else the Downloads folder (where a browser would put it), else the home folder.
export function exportFolder(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  if (env.EXPORT_FOLDER) return env.EXPORT_FOLDER;
  const downloads = join(home, 'Downloads');
  return existsSync(downloads) ? downloads : home;
}

// Writes a file of the export, over one of the same name (the marked items of a day are one file, written again as more are marked).
// The name comes from a headline or a date (markdownFileName, markedFileName): it has no folders in it. Returns the file written.
export function writeExport(name: string, text: string, folder = exportFolder()): string {
  if (name !== name.replace(/[/\\]/g, '') || name.startsWith('.')) throw new Error(`"${name}" is not a file name`);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, name);
  writeFileSync(file, text);
  return file;
}

// A Chrome or Chromium to draw a card with (renderCard): SENTINEL_CHROME, else the usual names and places. Null when there is none.
const BROWSERS = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'chrome',
  'brave-browser',
  'microsoft-edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
];
export async function findBrowser(env: Record<string, string | undefined> = process.env): Promise<string | null> {
  for (const browser of [env.SENTINEL_CHROME, ...BROWSERS]) {
    if (!browser) continue;
    const probe = await run(browser, ['--version'], 10_000);
    if (!probe.error) return browser;
  }
  return null;
}

// Runs a program without waiting on the event loop, so the screen keeps answering keys meanwhile (a drawing takes seconds).
function run(cmd: string, args: string[], timeout: number): Promise<{ error?: Error; status: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore' });
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', (error) => (clearTimeout(timer), resolve({ error, status: null })));
    child.on('close', (status) => (clearTimeout(timer), resolve({ status })));
  });
}

// Draws a card (card.ts) as a .png of the export folder, twice the card's size, with a headless Chrome of its own profile (so it runs
// beside the browser the person has open), and puts it on the clipboard. Resolves to what to say on the bottom line. With no browser
// to draw it, the page itself is written instead, for the person to open and take a screenshot of.
export async function renderCard(
  name: string,
  html: string,
  folder = exportFolder(),
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  if (name !== name.replace(/[/\\]/g, '') || name.startsWith('.') || !name.endsWith('.png'))
    throw new Error(`"${name}" is not a name for an image`);
  const browser = await findBrowser(env);
  if (!browser) {
    const page = writeExport(name.replace(/\.png$/, '.html'), html, folder);
    return `No Chrome or Chromium to draw the image (set SENTINEL_CHROME): the page is at ${page}, open it and take a screenshot`;
  }
  const work = mkdtempSync(join(tmpdir(), 'sentinel-card-'));
  try {
    const page = join(work, 'card.html');
    writeFileSync(page, html);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, name);
    rmSync(file, { force: true });
    const drawn = await run(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--disable-extensions',
        `--user-data-dir=${join(work, 'profile')}`,
        '--force-device-scale-factor=2',
        `--window-size=${CARD_WIDTH},${CARD_HEIGHT}`,
        '--virtual-time-budget=6000', // lets the fonts arrive before the picture is taken
        `--screenshot=${file}`,
        pathToFileURL(page).href,
      ],
      90_000,
    );
    if (drawn.error) throw drawn.error;
    if (!existsSync(file)) throw new Error(`${browser} drew no image (exit code ${drawn.status})`);
    const copied = copyImageToClipboard(file, env);
    return `Image written to ${file}${copied ? ` and copied (by ${copied})` : ' (not copied: no clipboard tool for images here)'}`;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// The editor Shift+I opens a card's text in: VISUAL, else EDITOR, else nvim. A setting may carry arguments ("code --wait").
export function editorOf(env: Record<string, string | undefined> = process.env): [string, string[]] {
  const [cmd, ...args] = (env.VISUAL || env.EDITOR || 'nvim').trim().split(/\s+/);
  return [cmd!, args];
}

// Lets the person edit a card's text (cardText) in the editor before it is drawn: the text goes to a file named after the image, the
// editor takes the terminal until it is quit (the screen must be handed over first: main.tsx suspends Ink around this), and what was
// saved is read back as the card. Throws when the editor fails or is quit with an error (:cq), or the text has no headline.
export async function editCard(
  card: Card,
  name: string,
  env: Record<string, string | undefined> = process.env,
): Promise<Card> {
  const work = mkdtempSync(join(tmpdir(), 'sentinel-card-'));
  try {
    const file = join(work, `${name.replace(/\.png$/, '')}.txt`);
    writeFileSync(file, cardText(card));
    const [cmd, args] = editorOf(env);
    const edited = await new Promise<{ error?: Error; status: number | null }>((resolve) => {
      const child = spawn(cmd, [...args, file], { stdio: 'inherit' });
      child.on('error', (error) => resolve({ error, status: null }));
      child.on('close', (status) => resolve({ status }));
    });
    if (edited.error) throw new Error(`${cmd} could not be run (${edited.error.message}): nothing drawn`);
    if (edited.status !== 0)
      throw new Error(`${cmd} was quit with an error (exit code ${edited.status}): nothing drawn`);
    return parseCardText(readFileSync(file, 'utf8'));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// Puts a .png on the clipboard, to paste into a post: with the desktop's tool, as copyToClipboard does for text (the terminal cannot
// take an image). Returns how, or null when no tool could.
export function copyImageToClipboard(
  file: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (process.platform === 'darwin') {
    const script = `set the clipboard to (read (POSIX file ${JSON.stringify(file)}) as «class PNGf»)`;
    const ran = spawnSync('osascript', ['-e', script], { stdio: 'ignore', timeout: 10_000 });
    return !ran.error && ran.status === 0 ? 'osascript' : null;
  }
  if (process.platform === 'win32') return null;
  const tools: [string, string[]][] = [
    ...(env.WAYLAND_DISPLAY ? ([['wl-copy', ['--type', 'image/png']]] as [string, string[]][]) : []),
    ...(env.DISPLAY
      ? ([['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i', file]]] as [string, string[]][])
      : []),
  ];
  const png = readFileSync(file);
  for (const [cmd, args] of tools) {
    const ran = spawnSync(cmd, args, {
      input: cmd === 'wl-copy' ? png : undefined,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 10_000,
    });
    if (!ran.error && ran.status === 0) return cmd;
  }
  return null;
}

// Puts text on the clipboard: with the desktop's own tool when there is one, else by asking the terminal (OSC 52, which also works over
// ssh in the terminals that allow it). Returns how, for the bottom line.
export function copyToClipboard(text: string, env: Record<string, string | undefined> = process.env): string {
  const tools: [string, string[]][] =
    process.platform === 'darwin'
      ? [['pbcopy', []]]
      : process.platform === 'win32'
        ? [['clip', []]]
        : [
            ...(env.WAYLAND_DISPLAY ? ([['wl-copy', []]] as [string, string[]][]) : []),
            ...(env.DISPLAY
              ? ([
                  ['xclip', ['-selection', 'clipboard']],
                  ['xsel', ['--clipboard', '--input']],
                ] as [string, string[]][])
              : []),
          ];
  for (const [cmd, args] of tools) {
    // The tool stays behind to serve the clipboard, so its output is not waited for.
    const ran = spawnSync(cmd, args, { input: text, stdio: ['pipe', 'ignore', 'ignore'], timeout: 3000 });
    if (!ran.error && ran.status === 0) return cmd;
  }
  process.stdout.write(`\u001b]52;c;${Buffer.from(text, 'utf8').toString('base64')}\u0007`);
  return 'the terminal';
}

export function prune(marks: ReadMarks, today: string): ReadMarks {
  const cut = new Date(Date.parse(today) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  return new Map([...marks].filter(([, marked]) => marked >= cut));
}

export function loadMarks(file = marksFile()): ReadMarks {
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const marks = new Map(Object.entries(stored).filter((e): e is [string, string] => typeof e[1] === 'string'));
    return prune(marks, new Date().toISOString().slice(0, 10));
  } catch {
    return new Map(); // no file yet, or one that is not ours
  }
}

export function saveMarks(marks: ReadMarks, file = marksFile()): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(Object.fromEntries(marks)));
}

// The ISO week a date is in, as eye-of-sauron names its minutes folders: "2026-48".
export function isoWeek(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)); // the Thursday of this week decides its year
  const week = Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-${String(week).padStart(2, '0')}`;
}

// Save: appends an entry to <MINUTES_FOLDER>/<year>-<week>/own.md, the file eye-of-sauron writes to. Returns the file written.
export function saveToMinutes(entry: string, folder = process.env.MINUTES_FOLDER, now = new Date()): string {
  if (!folder) throw new Error('MINUTES_FOLDER is not set: say where the minutes are kept');
  const file = join(folder, isoWeek(now), 'own.md');
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `\n${entry.trimEnd()}\n`);
  return file;
}

// Opens a link in the person's browser. The link is data from the API: only http(s), and never through a shell.
export function openInBrowser(url: string): void {
  if (!/^https?:\/\//i.test(url)) throw new Error('not a web link');
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); // no browser opener on this machine: the link is on the page to copy
  child.unref();
}

// The sign-in of this terminal (pnpm tui login): the site, the session's token, and who it is. The token is a credential, so the file is
// the person's only (0600), like an ssh key.
export interface StoredLogin {
  site: string;
  token: string;
  email: string;
  role: string;
}

export function loadLogin(file = stateFile('tui-login.json')): StoredLogin | null {
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoredLogin>;
    const { site, token, email, role } = stored;
    return typeof site === 'string' && typeof token === 'string' && site && token
      ? { site, token, email: typeof email === 'string' ? email : '', role: typeof role === 'string' ? role : '' }
      : null;
  } catch {
    return null;
  }
}

export function saveLogin(login: StoredLogin, file = stateFile('tui-login.json')): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(login), { mode: 0o600 });
  chmodSync(file, 0o600); // a file that was already there keeps its old mode otherwise
}

export function forgetLogin(file = stateFile('tui-login.json')): void {
  rmSync(file, { force: true });
}
