import { useSyncExternalStore } from 'react';

/** The width up to which the app has its phone layout; the same as in app.css. */
const PHONE = window.matchMedia('(max-width: 760px)');
const watch = (changed: () => void) => {
  PHONE.addEventListener('change', changed);
  return () => PHONE.removeEventListener('change', changed);
};

export const isPhone = () => PHONE.matches;
export const usePhone = () => useSyncExternalStore(watch, isPhone);
