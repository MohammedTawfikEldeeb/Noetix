import { createContext, useContext, useEffect, useRef, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

type RouterState = { path: string; search: URLSearchParams; navigate: (to: string, opts?: { replace?: boolean }) => void };
const RouterCtx = createContext<RouterState>({ path: '/', search: new URLSearchParams(), navigate: () => undefined });

/** Asked before the page is left for another one, while there is something on it that would be lost. */
let leaveQuestion: string | null = null;
const mayLeave = () => !leaveQuestion || window.confirm(leaveQuestion);

/** Ask `question` before this page is left, by a link, the back button, a reload or closing the tab. Null asks nothing. */
export function useLeaveQuestion(question: string | null) {
  useEffect(() => {
    if (!question) return;
    leaveQuestion = question;
    // The browser shows its own words here.
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', unload);
    return () => {
      leaveQuestion = null;
      window.removeEventListener('beforeunload', unload);
    };
  }, [question]);
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(() => ({ path: window.location.pathname, search: window.location.search }));
  // The address as it was before a back or forward, to put back when the reader stays.
  const here = useRef('');
  useEffect(() => {
    const onPop = () => {
      if (!mayLeave()) {
        window.history.pushState({}, '', here.current);
        return;
      }
      setLoc({ path: window.location.pathname, search: window.location.search });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const navigate = (to: string, opts: { replace?: boolean } = {}) => {
    const url = new URL(to, window.location.origin);
    if (url.pathname !== loc.path && !mayLeave()) return;
    if (opts.replace) window.history.replaceState({}, '', url);
    else window.history.pushState({}, '', url);
    setLoc({ path: url.pathname, search: url.search });
    if (!url.hash) window.scrollTo({ top: 0 });
  };
  here.current = loc.path + loc.search;
  return <RouterCtx.Provider value={{ path: loc.path, search: new URLSearchParams(loc.search), navigate }}>{children}</RouterCtx.Provider>;
}

export const useRouter = () => useContext(RouterCtx);

/** An in-app link: a normal <a href> that changes the page without a reload. */
export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const { navigate } = useRouter();
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (to.startsWith('#')) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handle} {...rest} />;
}

/** `/youtube/abc` against `/youtube/:id` → { id: 'abc' }, else null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const a = path.replace(/\/+$/, '').split('/').filter(Boolean);
  if (p.length !== a.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    const seg = p[i]!;
    if (seg.startsWith(':')) out[seg.slice(1)] = decodeURIComponent(a[i]!);
    else if (seg !== a[i]) return null;
  }
  return out;
}
