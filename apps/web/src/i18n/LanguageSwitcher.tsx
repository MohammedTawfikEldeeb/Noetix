import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { LOCALES, getLocale, localePath, splitLocale, type Locale } from './index';

/**
 * Opens the same page in the chosen language. Pages not translated yet go to that home page.
 * The choices are real links, so search engines find every language.
 */
export function LanguageSwitcher({ currentPath = '/' }: { currentPath?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const current = LOCALES.find((locale) => locale.code === getLocale())!;

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); toggle.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  function addressIn(locale: Locale): string {
    const { path } = splitLocale(currentPath);
    const here = localePath(path, locale);
    return locale !== 'en' && here === path ? localePath('/', locale) : here;
  }

  // The click stops here so that opening the list does not also close the mobile menu around it.
  return (
    <div className={`lang-switch${open ? ' open' : ''}`} ref={root} onClick={(event) => event.stopPropagation()}>
      <button ref={toggle} type="button" className="lang-btn" aria-label={`Language: ${current.name}`} aria-expanded={open} aria-controls="lang-menu" onClick={() => setOpen((value) => !value)}>
        <Globe size={15} aria-hidden="true"/>
        <span className="lang-name" lang={current.lang}>{current.name}</span>
        <span className="lang-code" aria-hidden="true">{current.code.toUpperCase()}</span>
        <ChevronDown size={13} className="lang-caret" aria-hidden="true"/>
      </button>
      <ul className="lang-menu" id="lang-menu" hidden={!open}>
        {LOCALES.map((locale) => {
          const chosen = locale.code === current.code;
          return <li key={locale.code}>
            {/* The direction goes on the name alone, so every row lines up the page's way. */}
            <a href={addressIn(locale.code)} hrefLang={locale.lang} lang={locale.lang} aria-current={chosen || undefined}
              onClick={(event) => { if (chosen) { event.preventDefault(); setOpen(false); } }}>
              <bdi dir={locale.dir}>{locale.name}</bdi>{chosen && <Check size={14} aria-hidden="true"/>}
            </a>
          </li>;
        })}
      </ul>
    </div>
  );
}
