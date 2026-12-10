import { LENGTHS, LENGTH_SLIDES, THEMES, THEME_INFO, type ThemeId } from '@noetix/slides';
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import {
  DEFAULT_PREFERENCES,
  disconnectNotion,
  getBillingMe,
  getNotion,
  getPreferences,
  savePreferences,
  type BillingMe,
  type NotionInfo,
  type Preferences,
} from '../../../shared/api/api';
import { LanguagePicker } from '../../../shared/components/LanguagePicker';
import { formatDate, formatNumber, t } from '../../../shared/i18n';
import { useTheme, type ThemeChoice } from '../../../shared/theme/theme';
import { IconX } from '../../../shared/ui/icons';
import { ErrorNote, toast } from '../../../shared/ui/ui';
import { LANGUAGES } from '../../../shared/utils/languages';
import { openExternalUrl, openWebPath } from '../../../shared/utils/web-links';
import { CreditHistory, CreditPacks, creditsText } from '../../credits/components/Credits';
import { refreshCredits, useCredits } from '../../credits/services/credits.store';
import { supabase } from '../services/auth.service';
import { startNotionConnect } from '../services/notion-connect';
import { openSignIn } from '../services/web-app';
import { rememberUserSignOut } from '../session/auth-handoff';

const getThemeTiles = (): { id: ThemeChoice; name: string; bg: string; side: string; line: string }[] => [
  { id: 'light', name: t('Light'), bg: '#FAF8F3', side: '#FFFFFF', line: '#E2DDD1' },
  { id: 'dark', name: t('Dark'), bg: '#14151A', side: '#22232A', line: '#3A3B42' },
  {
    id: 'system',
    name: t('Match my device'),
    bg: 'linear-gradient(90deg, #FAF8F3 50%, #14151A 50%)',
    side: '#E9E5DC',
    line: '#9A9AA0',
  },
];

const getVideoTypes = (): { id: Preferences['video_summary_type']; name: string; desc: string }[] => [
  { id: 'quick', name: t('Quick'), desc: t('The main points in a few lines.') },
  { id: 'detailed', name: t('Detailed'), desc: t('Key points with clickable timestamps.') },
  { id: 'transcript', name: t('Walk-through'), desc: t('Section by section, in video order.') },
];

export function AccountSettings({
  open,
  onClose,
  session,
}: {
  open: boolean;
  onClose: () => void;
  session: Session;
}) {
  const [theme, setTheme] = useTheme();
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [me, setMe] = useState<BillingMe | null>(null);
  const credits = useCredits();
  const [notion, setNotion] = useState<NotionInfo | null>(null);
  const [notionBusy, setNotionBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!open) return;
    getPreferences()
      .then((p) => {
        setPrefs(p);
        setLoaded(true);
      })
      .catch((e) => {
        setError(e);
        setLoaded(true);
      });
    getBillingMe().then(setMe).catch(() => undefined);
    void refreshCredits();
    getNotion()
      .then(setNotion)
      .catch(() => setNotion({ connected: false }));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, onClose]);

  if (!open) return null;

  const update = async (patch: Partial<Preferences>) => {
    const before = prefs;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try {
      setPrefs({ ...DEFAULT_PREFERENCES, ...(await savePreferences(next)) });
      toast(t('Saved'));
    } catch (e) {
      setPrefs(before);
      setError(e);
    }
  };

  const doSignOut = async () => {
    setSigningOut(true);
    try {
      await rememberUserSignOut();
      await supabase.auth.signOut({ scope: 'global' }).catch(() => supabase.auth.signOut({ scope: 'local' }));
      onClose();
    } catch (e) {
      setError(e);
      setSigningOut(false);
    }
  };

  const doNotion = async () => {
    setError(null);
    if (notion?.connected) {
      setNotionBusy(true);
      try {
        await disconnectNotion();
        setNotion({ connected: false });
      } catch (e) {
        setError(e);
      } finally {
        setNotionBusy(false);
      }
      return;
    }
    setNotionBusy(true);
    startNotionConnect({
      onConnected: (info) => {
        setNotion(info);
        setNotionBusy(false);
        toast(t('Notion is connected. Export any summary or notes to it.'));
      },
      onError: (e) => {
        setError(e);
        setNotionBusy(false);
      },
      onCancel: () => {
        setNotionBusy(false);
      },
    });
  };

  const meta = (session.user.user_metadata ?? {}) as Record<string, unknown>;
  const name =
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    session.user.email ||
    t('Account');
  const avatar = typeof meta.avatar_url === 'string' ? meta.avatar_url : null;
  const ends = me?.period_end ? formatDate(me.period_end, { month: 'short', day: 'numeric' }) : '';

  return (
    <div
      className="ext-drawer-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ext-drawer" role="dialog" aria-modal="true" aria-label={t('Preferences')}>
        <header className="ext-drawer-head">
          <h2>
            {t('Preferences')}
            <span className="dot">.</span>
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('Close')}>
            <IconX size={16} />
          </button>
        </header>

        <div className="ext-drawer-body">
          <ErrorNote error={error} />

          <section className="section">
            <div className="row" style={{ gap: 12 }}>
              <span className="avatar" style={{ flex: '0 0 44px', width: 44, height: 44, fontSize: 17 }}>
                {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : name.slice(0, 1).toUpperCase()}
              </span>
              <div className="grow" style={{ minWidth: 0 }}>
                <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</b>
                <span className="sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {session.user.email}
                </span>
              </div>
              <button type="button" className="btn sm" onClick={() => void doSignOut()} disabled={signingOut}>
                {signingOut ? t('Signing out…') : t('Sign out')}
              </button>
            </div>
          </section>

          <section className="section plan-section">
            <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="grow">
                <h2>{t('Plan & usage')}</h2>
                <span className="sub">
                  {me
                    ? `${t('{plan} plan', { plan: me.plan.name })}${
                        me.plan.id === 'free'
                          ? ''
                          : me.cancel_at_period_end
                            ? ` · ${t('ends {date}', { date: ends })}`
                            : ends
                              ? ` · ${t('renews {date}', { date: ends })}`
                              : ''
                      }`
                    : t('Loading…')}
                </span>
              </div>
              <button type="button" className="btn primary sm" onClick={() => openWebPath('/pricing')}>
                {t('See plans')}
              </button>
              {me?.subscription?.manage_url && (
                <button type="button" className="btn sm" onClick={() => openExternalUrl(me.subscription!.manage_url!)}>
                  {t('Billing')}
                </button>
              )}
            </div>
            {credits && (
              <div className="chips">
                {[
                  t('{credits} left', { credits: creditsText(credits.balance) }),
                  credits.plan.limit !== null
                    ? t('{left} of {limit} this month', {
                        left: formatNumber(credits.plan.remaining ?? 0),
                        limit: formatNumber(credits.plan.limit),
                      })
                    : null,
                  credits.extra - (credits.welcome?.remaining ?? 0) > 0
                    ? t('{n} bought, never expire', { n: formatNumber(credits.extra - (credits.welcome?.remaining ?? 0)) })
                    : null,
                  credits.welcome ? t('{n} free welcome credits', { n: formatNumber(credits.welcome.remaining) }) : null,
                ]
                  .filter(Boolean)
                  .map((text) => (
                    <span
                      key={text}
                      className="chip sm"
                      style={{
                        background: 'var(--inverse-2)',
                        borderColor: 'var(--inverse-2)',
                        color: 'var(--inverse-ink)',
                        pointerEvents: 'none',
                      }}
                    >
                      {text}
                    </span>
                  ))}
              </div>
            )}
          </section>

          <section className="section">
            <div>
              <h2>{t('Credits')}</h2>
              <span className="sub">{t('Every AI action uses credits. Your plan refills each month; credits you buy never expire.')}</span>
            </div>
            {credits && credits.packs.length > 0 && (
              <CreditPacks packs={credits.packs} signedIn={true} onSignIn={() => void openSignIn()} />
            )}
            <b style={{ marginTop: 4 }}>{t('Recent activity')}</b>
            <CreditHistory />
          </section>

          <section className="section">
            <div>
              <h2>{t('Appearance')}</h2>
              <span className="sub">{t('Applies to this browser.')}</span>
            </div>
            <div className="row" style={{ alignItems: 'center', gap: 10 }}>
              <div className="grow">
                <b>{t('App language')}</b>
              </div>
              <LanguagePicker />
            </div>
            <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              {getThemeTiles().map((tile) => (
                <button
                  key={tile.id}
                  type="button"
                  className={`theme-tile${theme === tile.id ? ' on' : ''}`}
                  onClick={() => setTheme(tile.id)}
                  aria-pressed={theme === tile.id}
                >
                  <span className="pv" style={{ background: tile.bg, height: 48 }}>
                    <span style={{ width: 18, borderRadius: 4, background: tile.side }} />
                    <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 4 }}>
                      <span style={{ height: 4, width: '70%', borderRadius: 2, background: tile.line }} />
                      <span style={{ height: 4, width: '45%', borderRadius: 2, background: tile.line }} />
                      <span style={{ height: 4, width: 12, borderRadius: 2, background: '#1F5FF3' }} />
                    </span>
                  </span>
                  <b style={{ fontSize: 12 }}>{tile.name}</b>
                </button>
              ))}
            </div>
          </section>

          <section className="section">
            <h2>{t('Summaries & language')}</h2>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label htmlFor="ext-lang" className="grow">
                <b>{t('Answer language')}</b>
                <span className="sub">{t('“Same as the source” answers in the language of the video or document.')}</span>
              </label>
              <select
                id="ext-lang"
                className="select"
                value={prefs.language}
                onChange={(e) => void update({ language: e.target.value as Preferences['language'] })}
                disabled={!loaded}
              >
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.id === 'auto' ? t('Auto — match the source') : l.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="divider" />
            <b>{t('Video summaries')}</b>
            <div className="stack" style={{ gap: 8 }}>
              {getVideoTypes().map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`radio-card${prefs.video_summary_type === s.id ? ' on' : ''}`}
                  onClick={() => void update({ video_summary_type: s.id })}
                  aria-pressed={prefs.video_summary_type === s.id}
                  disabled={!loaded}
                >
                  <b>{s.name}</b>
                  <small>{s.desc}</small>
                </button>
              ))}
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="grow">
                <b>{t('PDF and web page summaries')}</b>
              </span>
              <div className="seg" style={{ flex: '0 1 220px' }}>
                {(['quick', 'detailed'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={prefs.webpage_summary_type === k}
                    onClick={() => void update({ webpage_summary_type: k })}
                    disabled={!loaded}
                  >
                    {k === 'quick' ? t('Quick') : t('Detailed')}
                  </button>
                ))}
              </div>
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="grow">
                <b>{t('Open videos on')}</b>
              </span>
              <div className="seg" style={{ flex: '0 1 260px' }}>
                {(['summary', 'notes', 'chat'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={prefs.default_tab === k}
                    onClick={() => void update({ default_tab: k })}
                    disabled={!loaded}
                  >
                    {k === 'summary' ? t('Summary') : k === 'notes' ? t('Notes') : t('Chat')}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="section">
            <h2>{t('Slides')}</h2>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="grow">
                <b>{t('Deck length')}</b>
              </span>
              <div className="seg" style={{ flex: '1 1 260px' }}>
                {LENGTHS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={prefs.slide_length === l}
                    onClick={() => void update({ slide_length: l })}
                    disabled={!loaded}
                  >
                    {l === 'short' ? t('Short') : l === 'standard' ? t('Standard') : t('Detailed')} · {LENGTH_SLIDES[l]}
                  </button>
                ))}
              </div>
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label htmlFor="ext-slide-theme" className="grow">
                <b>{t('Theme')}</b>
              </label>
              <select
                id="ext-slide-theme"
                className="select"
                value={prefs.slide_theme ?? ''}
                onChange={(e) => void update({ slide_theme: (e.target.value || null) as ThemeId | null })}
                disabled={!loaded}
              >
                <option value="">{t('Ask me each time')}</option>
                {THEMES.map((id) => (
                  <option key={id} value={id}>
                    {THEME_INFO[id].name}
                  </option>
                ))}
              </select>
            </div>
          </section>

          <section className="section">
            <h2>{t('Connections')}</h2>
            <div className="row" style={{ gap: 10 }}>
              <span className="avatar" style={{ borderRadius: 10, background: 'var(--surface-2)', color: 'var(--ink)' }}>
                N
              </span>
              <div className="grow">
                <b>{t('Notion')}</b>
                <span className="sub">
                  {notion?.connected
                    ? notion.workspace_name
                      ? t('Connected to {workspace}.', { workspace: notion.workspace_name })
                      : t('Connected.')
                    : t('Send notes and summaries to a Notion page.')}
                </span>
              </div>
              <button
                type="button"
                className={`btn sm${notion?.connected ? '' : ' dark'}`}
                onClick={() => void doNotion()}
                disabled={!notion || notionBusy}
              >
                {notionBusy ? <span className="spinner" /> : notion?.connected ? t('Disconnect') : t('Connect')}
              </button>
            </div>
            <div className="divider" />
            <div className="row" style={{ gap: 10 }}>
              <span className="avatar" style={{ borderRadius: 10, background: '#EEEAFB', color: '#6D4AFF' }}>
                O
              </span>
              <div className="grow">
                <b>{t('Obsidian')}</b>
                <span className="sub">{t('Open a summary or note, choose Export, then Obsidian.')}</span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
