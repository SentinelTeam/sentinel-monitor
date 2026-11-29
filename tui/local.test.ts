import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  editCard,
  editorOf,
  exportFolder,
  forgetLogin,
  isoWeek,
  loadFormat,
  loadKept,
  loadLogin,
  loadMarks,
  prune,
  saveFormat,
  saveKept,
  saveLogin,
  saveMarks,
  saveToMinutes,
  writeExport,
} from './local';

test('isoWeek names the week as ISO 8601 does, across the turn of a year', () => {
  expect(isoWeek(new Date(2026, 10, 25))).toBe('2026-48');
  expect(isoWeek(new Date(2027, 0, 1))).toBe('2026-53'); // a Friday: still the last week of 2026
  expect(isoWeek(new Date(2024, 11, 30))).toBe('2025-01'); // a Monday: already the first week of 2025
});

test('the marks are written and read back, and a file that is not ours reads as no marks', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tui-')), 'deep', 'read.json');
  expect(loadMarks(file).size).toBe(0);
  const today = new Date().toISOString().slice(0, 10);
  saveMarks(new Map([['i101', today]]), file);
  expect([...loadMarks(file)]).toEqual([['i101', today]]);
});

test('a mark older than 90 days is dropped', () => {
  const marks = new Map([
    ['old', '2026-08-01'],
    ['recent', '2026-11-01'],
  ]);
  expect([...prune(marks, '2026-11-25').keys()]).toEqual(['recent']);
});

test("Save appends to the week's file of the minutes folder, and says so when no folder is set", () => {
  const folder = mkdtempSync(join(tmpdir(), 'minutes-'));
  const entry = 'A title\nWhat happened.\nhttps://example.org/1\n';
  const file = saveToMinutes(entry, folder, new Date(2026, 10, 25));
  saveToMinutes('A second one', folder, new Date(2026, 10, 25));
  expect(file).toBe(join(folder, '2026-48', 'own.md'));
  expect(readFileSync(file, 'utf8')).toBe('\nA title\nWhat happened.\nhttps://example.org/1\n\nA second one\n');
  expect(() => saveToMinutes(entry, '')).toThrow('MINUTES_FOLDER is not set');
});

test('what is marked and the format are written and read back; with no file, nothing is marked and the format is plain', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tui-'));
  expect(loadKept(join(dir, 'marked.json'))).toEqual([]);
  expect(loadFormat(join(dir, 'format'))).toBe('plain');
  const one = { id: 'day:2026-11-24:ai.1', headline: 'A', desk: 'AI', texts: { plain: 'p', markdown: 'm' } };
  saveKept([one], join(dir, 'deep', 'marked.json'));
  saveFormat('markdown', join(dir, 'format'));
  expect(loadKept(join(dir, 'deep', 'marked.json'))).toEqual([one]);
  expect(loadFormat(join(dir, 'format'))).toBe('markdown');
});

test('a file of the export goes to EXPORT_FOLDER, else Downloads, else home; a name with a folder in it is refused', () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  expect(exportFolder({ EXPORT_FOLDER: '/somewhere' }, home)).toBe('/somewhere');
  expect(exportFolder({}, home)).toBe(home);
  const file = writeExport('a-headline.md', 'text\n', join(home, 'Downloads'));
  expect(exportFolder({}, home)).toBe(join(home, 'Downloads'));
  expect(readFileSync(file, 'utf8')).toBe('text\n');
  expect(() => writeExport('../a.md', 'x', home)).toThrow('is not a file name');
});

test('the sign-in is kept in a file only its owner can read, read back, and forgotten on sign-out', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'tui-')), 'deep', 'login.json');
  expect(loadLogin(file)).toBeNull();
  const login = { site: 'https://m.example.org', token: 'the-token', email: 'ana@example.org', role: 'analyst' };
  saveLogin(login, file);
  expect(loadLogin(file)).toEqual(login);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  // A file that was there with wider rights is narrowed.
  writeFileSync(file, '{}', { mode: 0o644 });
  saveLogin(login, file);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(loadLogin(file)).toEqual(login);
  forgetLogin(file);
  expect(loadLogin(file)).toBeNull();
  forgetLogin(file); // nothing to forget: no error
  writeFileSync(file, '{"site":"https://m.example.org"}');
  expect(loadLogin(file)).toBeNull(); // no token: not a sign-in
});

test('the editor is VISUAL, else EDITOR, else nvim, with its arguments', () => {
  expect(editorOf({ VISUAL: 'code  --wait', EDITOR: 'vim' })).toEqual(['code', ['--wait']]);
  expect(editorOf({ EDITOR: 'vim' })).toEqual(['vim', []]);
  expect(editorOf({ VISUAL: '' })).toEqual(['nvim', []]);
});

test('editCard gives the editor the card as text, named after the image, and reads back what was saved', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'editor-'));
  const card = {
    headline: 'Vessel boarded',
    text: 'Off Palau.',
    sources: [{ label: 'Reuters · news', url: 'https://r.com' }],
  };
  // An "editor" that keeps what it was given, and one that adds to the headline, as a person would.
  const seen = join(dir, 'seen.txt');
  const look = join(dir, 'look.sh');
  writeFileSync(look, `#!/bin/sh\ncp "$1" ${seen}\nsed -i 's/^Vessel/Chinese-owned vessel/' "$1"\n`);
  chmodSync(look, 0o755);
  const edited = await editCard(card, 'vessel-boarded.png', { VISUAL: look });
  expect(edited).toEqual({ ...card, headline: 'Chinese-owned vessel boarded' });
  expect(readFileSync(seen, 'utf8')).toBe(
    'Vessel boarded\n\nOff Palau.\n\nSources:\n- Reuters · news | https://r.com\n',
  );
  // The editor quit with an error (nvim's :cq), or not there at all: nothing is drawn.
  await expect(editCard(card, 'x.png', { VISUAL: 'false' })).rejects.toThrow(
    'false was quit with an error (exit code 1)',
  );
  await expect(editCard(card, 'x.png', { VISUAL: join(dir, 'no-such-editor') })).rejects.toThrow('could not be run');
});
