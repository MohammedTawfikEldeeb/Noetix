import { useEffect, useRef, useState, type ReactNode } from 'react';
import { loadCatalog } from '../../features/credits/services/credits.store';
import {
  getPreferences,
  savePreferences,
  selectedModel,
  setSelectedModel,
  type ModelCatalog,
  type OutputLanguage,
  type Preferences,
} from '../api/api';
import { t } from '../i18n';
import { IconCheck, IconChevronDown, IconGlobe, IconStar } from '../ui/icons';
import { toast } from '../ui/ui';
import { LANGUAGES } from '../utils/languages';
import { openWebPath } from '../utils/web-links';

function useSelectedModel(): string {
  const [model, setModel] = useState(selectedModel);
  useEffect(() => {
    const on = () => setModel(selectedModel());
    window.addEventListener('noetix-model', on);
    return () => window.removeEventListener('noetix-model', on);
  }, []);
  return model;
}

/** A pill that opens a list under it; closes on outside click or Escape. */
function Picker({
  icon,
  label,
  title,
  children,
  open,
  setOpen,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  children: ReactNode;
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', esc);
    };
  }, [open, setOpen]);
  return (
    <div className="picker" ref={ref}>
      <button
        type="button"
        className={`picker-btn${open ? ' open' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={title}
      >
        {icon}
        <span className="picker-label">{label}</span>
        <IconChevronDown size={14} />
      </button>
      {open && (
        <div className="picker-pop" role="listbox" aria-label={title}>
          {children}
        </div>
      )}
    </div>
  );
}

/** The model and output-language choice, shown at the top of the study panel. */
export function ModelBar() {
  const model = useSelectedModel();
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [openModel, setOpenModel] = useState(false);
  const [openLang, setOpenLang] = useState(false);

  useEffect(() => {
    loadCatalog()
      .then((c) => {
        setCatalog(c);
        if (model !== 'auto' && !c.models.some((m) => m.id === model && !m.locked)) setSelectedModel('auto');
      })
      .catch(() => undefined);
    getPreferences().then(setPrefs).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fallback = catalog?.models.find((m) => m.id === catalog.default) ?? catalog?.models.find((m) => m.is_default);
  const current = catalog?.models.find((m) => m.id === model);
  const modelLabel = current ? current.display_name : `${t('Auto')}${fallback ? ` · ${fallback.display_name}` : ''}`;
  const lang = LANGUAGES.find((l) => l.id === (prefs?.language ?? 'auto'));

  const pickLanguage = async (id: OutputLanguage) => {
    if (!prefs) return;
    const before = prefs;
    const next = { ...prefs, language: id };
    setPrefs(next);
    setOpenLang(false);
    try {
      await savePreferences(next);
      toast(
        id === 'auto'
          ? t('Noetix will write in the source’s language.')
          : t('Noetix will write in {language}.', { language: LANGUAGES.find((l) => l.id === id)?.label ?? id }),
      );
    } catch {
      setPrefs(before);
      toast(t('Could not save the language.'));
    }
  };

  const available = catalog?.models.filter((m) => !m.locked) ?? [];
  const locked = catalog?.models.filter((m) => m.locked) ?? [];

  return (
    <div className="model-bar">
      <Picker
        icon={<IconStar size={14} />}
        label={catalog ? modelLabel : t('Model')}
        title={t('AI model')}
        open={openModel}
        setOpen={setOpenModel}
      >
        <button
          type="button"
          role="option"
          aria-selected={model === 'auto'}
          className="picker-item"
          onClick={() => {
            setSelectedModel('auto');
            setOpenModel(false);
          }}
        >
          <span className="pi-main">
            <b>{t('Auto')}</b>
            <small>
              {t('Your plan’s default')}
              {fallback ? ` (${fallback.display_name})` : ''}
            </small>
          </span>
          {model === 'auto' && <IconCheck size={16} />}
        </button>
        {[
          { title: t('Standard · 1× credits'), list: available.filter((m) => m.credits <= 1) },
          { title: t('Advanced · more credits an action'), list: available.filter((m) => m.credits > 1) },
        ].map(
          (g) =>
            g.list.length > 0 && [
              <div key={g.title} className="picker-sep">
                {g.title}
              </div>,
              ...g.list.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={model === m.id}
                  className="picker-item"
                  onClick={() => {
                    setSelectedModel(m.id);
                    setOpenModel(false);
                  }}
                >
                  <span className="pi-main">
                    <b>{m.display_name}</b>
                    <small>
                      {[m.speed === 'thinking' ? t('Thinks first') : m.speed === 'fast' ? t('Fast') : null, m.description || m.provider]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <span className={`mult${m.credits > 1 ? ' up' : ''}`} title={t('Each action costs {n}× its price', { n: Math.max(1, m.credits) })}>
                    {Math.max(1, m.credits)}×
                  </span>
                  {model === m.id && <IconCheck size={16} />}
                </button>
              )),
            ],
        )}
        {locked.length > 0 && <div className="picker-sep">{t('More with an upgrade')}</div>}
        {locked.map((m) => (
          <button
            key={m.id}
            type="button"
            className="picker-item locked"
            onClick={() => {
              setOpenModel(false);
              openWebPath('/pricing');
            }}
          >
            <span className="pi-main">
              <b>{m.display_name}</b>
              <small>{m.speed === 'thinking' ? t('Thinks first') : m.provider}</small>
            </span>
            <span className="tag">{m.required_plan?.name ?? 'Pro'}</span>
          </button>
        ))}
        {!catalog && <div className="picker-sep">{t('Loading models…')}</div>}
      </Picker>
      <Picker
        icon={<IconGlobe size={14} />}
        label={lang?.id === 'auto' ? t('Source language') : lang?.label ?? t('Language')}
        title={t('Language Noetix writes in')}
        open={openLang}
        setOpen={setOpenLang}
      >
        {LANGUAGES.map((l) => (
          <button
            key={l.id}
            type="button"
            role="option"
            aria-selected={prefs?.language === l.id}
            className="picker-item"
            onClick={() => void pickLanguage(l.id)}
            disabled={!prefs}
          >
            <span className="pi-main">
              <b>{l.label}</b>
            </span>
            {prefs?.language === l.id && <IconCheck size={16} />}
          </button>
        ))}
      </Picker>
    </div>
  );
}
