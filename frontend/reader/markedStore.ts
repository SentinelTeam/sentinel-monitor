'use client';
// The browser side of marked.ts: reads and writes localStorage and tells every component on the page (and every other tab) when it
// changes. localStorage can be missing or throw (private windows, blocked site data), so every access is guarded and the page
// works without it.
import { useSyncExternalStore } from 'react';
import { parseMarked, toggleMarked, type Marked } from './marked';

const KEY = 'sentinel.marked.v1';
const EMPTY: Marked[] = []; // the same array every time, so React sees no change
let lastRaw: string | null = null;
let last: Marked[] = EMPTY;
const listeners = new Set<() => void>();

function read(): Marked[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return last; // storage is unavailable: keep what this page marked so far
  }
  if (raw !== lastRaw) {
    lastRaw = raw;
    last = parseMarked(raw);
  }
  return last;
}

function write(list: Marked[]) {
  const raw = JSON.stringify(list);
  try {
    window.localStorage.setItem(KEY, raw);
    lastRaw = raw;
  } catch {
    lastRaw = null; // not saved: the marks last until the page is closed
  }
  last = list;
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) onChange();
  }; // another tab marked something
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

export const useMarked = (): Marked[] => useSyncExternalStore(subscribe, read, () => EMPTY);
export const toggle = (item: Marked) => write(toggleMarked(read(), item));
export const clearMarked = () => write([]);
