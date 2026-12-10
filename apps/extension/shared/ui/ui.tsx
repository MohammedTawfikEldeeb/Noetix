import { t } from '../i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api/api';
import { openSignIn } from '../../features/auth/services/web-app';
import { openWebPath } from '../utils/web-links';
import { IconChevronDown, IconCheck, PdfMark, WebMark, YtMark } from './icons';

export type SourceKind = 'youtube' | 'pdf' | 'web';
const getSources = (): { id: SourceKind; label: string; hint: string; mark: ReactNode }[] => [
  { id: 'youtube', label: 'YouTube', hint: t('paste a link'), mark: <YtMark size={22} /> },
  { id: 'pdf', label: 'PDF', hint: t('upload a file'), mark: <PdfMark size={22} /> },
  { id: 'web', label: t('Web page'), hint: t('via extension'), mark: <WebMark size={20} /> },
];

/** The "YouTube ▾" button inside the link box, with its menu of source types. */
export function SourcePicker({
  value,
  onChange,
  only,
}: {
  value: SourceKind;
  onChange: (s: SourceKind) => void;
  only?: SourceKind[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const list = getSources().filter((s) => !only || only.includes(s.id));
  const current = getSources().find((s) => s.id === value)!;
  return (
    <div ref={ref} style={{ position: 'relative', flex: '0 0 auto' }}>
      <button type="button" className="source-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {current.mark}
        {current.label}
        <IconChevronDown size={14} style={{ color: 'var(--muted-2)' }} />
      </button>
      {open && (
        <div role="menu" aria-label={t('Source type')} className="menu" style={{ insetInlineStart: 0, top: 'calc(100% + 10px)' }}>
          {list.map((s) => (
            <button
              key={s.id}
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                onChange(s.id);
              }}
              style={{ fontWeight: s.id === value ? 600 : 400 }}
            >
              {s.mark}
              {s.label}
              {s.id === value ? (
                <IconCheck size={16} style={{ marginInlineStart: 'auto', color: 'var(--blue)' }} />
              ) : (
                <small>{s.hint}</small>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** An error from the API, with an upgrade or credits link when billing stopped it. */
export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message = t(error instanceof Error ? error.message : String(error));
  if (error instanceof ApiError && error.code === 'not_enough_credits' && error.credits) {
    const { amount, balance } = error.credits;
    return (
      <div className="alert info" role="alert">
        {balance > 0
          ? t('This needs {n} credits and you have {left} left.', { n: amount, left: balance })
          : t('You have no credits left.')}{' '}
        <button type="button" className="btn-inline-link" onClick={() => openWebPath('/pricing#credits')}>
          {t('Get more credits')}
        </button>
      </div>
    );
  }
  if (error instanceof ApiError && error.isBilling) {
    return (
      <div className="alert info" role="alert">
        {message}{' '}
        <button type="button" className="btn-inline-link" onClick={() => openWebPath('/pricing')}>
          {t('See plans')}
        </button>
      </div>
    );
  }
  if (error instanceof ApiError && error.status === 401) {
    return (
      <div className="alert" role="alert">
        {message}{' '}
        <button type="button" className="btn-inline-link" onClick={() => void openSignIn()}>
          {t('Sign in')}
        </button>
      </div>
    );
  }
  return (
    <div className="alert" role="alert">
      {message}
    </div>
  );
}

export function Stage({ text }: { text: string }) {
  return (
    <div className="stage" role="status">
      <span className="spinner" />
      {text}
    </div>
  );
}

type SkeletonShape = 'text' | 'rows' | 'cards' | 'card' | 'chat';

/**
 * A placeholder shaped like what is about to appear, with a soft shimmer, so the page feels
 * like it is filling in instead of waiting on a spinner.
 */
export function Skeleton({ shape = 'text', count = 3, label }: { shape?: SkeletonShape; count?: number; label?: string }) {
  const bar = (w: string, h = 12, key?: number) => <span key={key} className="sk" style={{ width: w, height: h }} />;
  const widths = ['92%', '100%', '84%', '96%', '70%', '88%', '60%'];
  let body: ReactNode;
  if (shape === 'rows') {
    body = Array.from({ length: count }, (_, i) => (
      <div key={i} className="sk-row" style={{ animationDelay: `${i * 70}ms` }}>
        <span className="sk sk-icon" />
        <span className="sk-lines">
          {bar(`${72 - (i % 3) * 14}%`, 13)}
          {bar(`${40 - (i % 2) * 10}%`, 10)}
        </span>
      </div>
    ));
  } else if (shape === 'cards') {
    body = (
      <div className="sk-cards">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="sk-card" style={{ animationDelay: `${i * 80}ms` }}>
            {bar('40%', 14)}
            {bar('55%', 30)}
            <span className="sk sk-block" />
            {bar('90%', 10)}
            {bar('80%', 10)}
            {bar('70%', 10)}
          </div>
        ))}
      </div>
    );
  } else if (shape === 'card') {
    body = (
      <>
        <div className="sk-flash">
          <span className="sk-flash-back" />
          <span className="sk-flash-back two" />
          <div className="sk-flash-face">
            {bar('22%', 10)}
            {bar('78%', 18)}
            {bar('58%', 18)}
          </div>
        </div>
        <div className="sk-flash-nav">
          {bar('32px', 32)}
          {bar('64px', 12)}
          {bar('32px', 32)}
        </div>
      </>
    );
  } else if (shape === 'chat') {
    body = (
      <>
        <div className="sk-bubble">
          {bar('86%')}
          {bar('64%')}
        </div>
        <div className="sk-bubble me">{bar('100%')}</div>
        <div className="sk-bubble">
          {bar('92%')}
          {bar('78%')}
          {bar('40%')}
        </div>
      </>
    );
  } else {
    body = (
      <>
        {bar('46%', 18)}
        {Array.from({ length: Math.max(count, 3) * 2 }, (_, i) => bar(widths[i % widths.length]!, 11, i))}
      </>
    );
  }
  return (
    <div className={`sk-wrap sk-${shape}`} role="status" aria-live="polite">
      <span className="sr-only">{label ?? t('Loading…')}</span>
      {body}
    </div>
  );
}

export function ComingSoon({ title, text, icon }: { title: string; text: string; icon: ReactNode }) {
  return (
    <div className="soon">
      <span
        style={{
          width: 56,
          height: 56,
          borderRadius: 16,
          background: 'var(--blue-soft)',
          color: 'var(--blue)',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {icon}
      </span>
      <span className="badge">{t('Coming soon')}</span>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

let toastTimer: number | undefined;
let pushToast: ((t: string) => void) | null = null;
export function toast(text: string) {
  pushToast?.(text);
}
export function Toaster() {
  const [text, setText] = useState('');
  useEffect(() => {
    pushToast = (next) => {
      setText(next);
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => setText(''), 3200);
    };
    return () => {
      pushToast = null;
    };
  }, []);
  return text ? (
    <div className="toast" role="status">
      {text}
    </div>
  ) : null;
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div
      className="modal-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
