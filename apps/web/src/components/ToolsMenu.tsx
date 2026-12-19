import { useId, useState, type ComponentType } from 'react';
import { t } from '../i18n';
import { Link } from '../lib/router';
import { EXTENSION_LIVE } from '../lib/supabase';
import { IconCards, IconChevronDown, IconGlobe, IconPdf, IconQuiz, IconSlides, IconYouTube } from './icons';

type Tool = { to?: string; icon: ComponentType<{ size?: number }>; name: string; text: string; color: string };

/** Every study tool, folded under one arrow on the home page until the user opens it. */
export function ToolsMenu() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const tools: Tool[] = [
    { to: '/youtube', icon: IconYouTube, name: t('YouTube'), text: t('Summary, notes and chat for any video'), color: '#ef4444' },
    { to: '/pdf', icon: IconPdf, name: t('PDF'), text: t('Read, highlight and ask about any file'), color: '#f97316' },
    { to: EXTENSION_LIVE ? '/web' : undefined, icon: IconGlobe, name: t('Web page'), text: EXTENSION_LIVE ? t('Study any article in the extension') : t('Coming soon'), color: '#10b981' },
    { to: '/slides', icon: IconSlides, name: t('Slides'), text: t('A ready deck from anything you study'), color: '#8b5cf6' },
    { to: '/library', icon: IconQuiz, name: t('Quizzes'), text: t('In every video and PDF: check what you remember'), color: '#1F5FF3' },
    { to: '/library', icon: IconCards, name: t('Flashcards'), text: t('In every video and PDF, with spaced review'), color: '#ec4899' },
  ];
  return (
    <div className={`tools-menu${open ? ' open' : ''}`}>
      <button type="button" className="tools-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span>{t('All tools')}</span><IconChevronDown size={16} />
      </button>
      <div className="tools-fold" id={id} hidden={!open}>
        <div className="tools-grid">
          {tools.map(({ to, icon: Icon, name, text, color }) => {
            const body = (
              <>
                <span className="tool-icon" style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}><Icon size={19} /></span>
                <span className="grow"><b>{name}</b><small>{text}</small></span>
              </>
            );
            return to
              ? <Link key={name} to={to} className="tool-card">{body}</Link>
              : <div key={name} className="tool-card soon" aria-disabled="true">{body}</div>;
          })}
        </div>
      </div>
    </div>
  );
}
