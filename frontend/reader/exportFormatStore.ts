'use client';
// The format of the copy and the download (plain or markdown, see markdown.ts), chosen in Settings → Export. It lives in the browser
// (localStorage), like the marks, so it is per browser. localStorage can be missing or throw (private windows, blocked site data), so
// every access is guarded and the page uses the default without it.
import { useSyncExternalStore } from 'react';
import { DEFAULT_FORMAT, isExportFormat, type ExportFormat } from './markdown';

const KEY = 'sentinel.exportFormat.v1';
const listeners = new Set<() => void>();
let current: ExportFormat | null = null; // what this page last read or wrote, for when storage is unavailable

function read(): ExportFormat {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (isExportFormat(raw)) current = raw;
  } catch {
    // storage is unavailable: keep what this page chose so far
  }
  return current ?? DEFAULT_FORMAT;
}

export function setExportFormat(format: ExportFormat) {
  current = format;
  try {
    window.localStorage.setItem(KEY, format);
  } catch {
    // not saved: the choice lasts until the page is closed
  }
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) onChange();
  }; // another tab chose
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

export const useExportFormat = (): ExportFormat => useSyncExternalStore(subscribe, read, () => DEFAULT_FORMAT);
