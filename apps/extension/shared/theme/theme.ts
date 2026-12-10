import { useEffect, useState } from 'react';
import { getKv, setKv, subscribeKv } from '../storage/sync-kv';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'noetix.v2.theme';
const listeners = new Set<(t: ThemeChoice) => void>();
let subscribedStorage = false;

function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

function apply(choice: ThemeChoice) {
  if (typeof document === 'undefined') return;
  const dark = choice === 'dark' || (choice === 'system' && prefersDark());
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function getTheme(): ThemeChoice {
  const saved = getKv(KEY);
  return saved === 'dark' || saved === 'system' ? saved : 'light';
}

export function initTheme(): void {
  apply(getTheme());
  if (!subscribedStorage) {
    subscribedStorage = true;
    subscribeKv(KEY, () => {
      const next = getTheme();
      apply(next);
      listeners.forEach((l) => l(next));
    });
  }
}

export function setTheme(choice: ThemeChoice): void {
  setKv(KEY, choice);
  apply(choice);
  listeners.forEach((l) => l(choice));
}

/** The current choice, and whether the page is dark right now. Follows the device in "system". */
export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void, boolean] {
  const [choice, setChoice] = useState(getTheme);
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.dataset.theme === 'dark' : false,
  );
  useEffect(() => {
    initTheme();
    const onChange = (c: ThemeChoice) => {
      setChoice(c);
      setDark(typeof document !== 'undefined' ? document.documentElement.dataset.theme === 'dark' : false);
    };
    listeners.add(onChange);
    const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
    const onMedia = () => {
      if (getTheme() === 'system') {
        apply('system');
        setDark(media?.matches ?? false);
      }
    };
    media?.addEventListener('change', onMedia);
    return () => {
      listeners.delete(onChange);
      media?.removeEventListener('change', onMedia);
    };
  }, []);
  return [choice, setTheme, dark];
}
