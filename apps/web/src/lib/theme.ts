import { useEffect, useState } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'noetix.v2.theme';
const listeners = new Set<(t: ThemeChoice) => void>();

function apply(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function getTheme(): ThemeChoice {
  // Until the user picks, the site follows the device's light or dark setting.
  const saved = localStorage.getItem(KEY);
  return saved === 'dark' || saved === 'light' ? saved : 'system';
}

export function setTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  apply(choice);
  listeners.forEach((l) => l(choice));
}

/** The current choice, and whether the page is dark right now. Follows the device in "system". */
export function useTheme(): [ThemeChoice, (c: ThemeChoice) => void, boolean] {
  const [choice, setChoice] = useState(getTheme);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    const onChange = (c: ThemeChoice) => { setChoice(c); setDark(document.documentElement.dataset.theme === 'dark'); };
    listeners.add(onChange);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMedia = () => { if (getTheme() === 'system') { apply('system'); setDark(media.matches); } };
    media.addEventListener('change', onMedia);
    return () => { listeners.delete(onChange); media.removeEventListener('change', onMedia); };
  }, []);
  return [choice, setTheme, dark];
}
