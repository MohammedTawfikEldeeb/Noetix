import { EXTENSION_LIVE } from '../lib/supabase';
import { formatDate, formatNumber, t } from '../i18n';
import { LanguagePicker } from '../components/LanguagePicker';
import { THEME_INFO, THEMES, LENGTHS, LENGTH_SLIDES, type ThemeId } from '@noetix/slides';
import { InstallButton } from '../components/InstallButton';
import { useEffect, useRef, useState } from 'react';
import { forgetPlan } from '../components/Sidebar';
import { CreditHistory, CreditPacks, creditsText } from '../components/Credits';
import { refreshCredits, useCredits } from '../lib/credits';
import { ErrorNote, Modal, toast } from '../components/ui';
import {
  cancelPlan, connectNotion, deleteAccount, disconnectNotion, getBillingMe, getNotion, getPreferences, savePreferences,
  DEFAULT_PREFERENCES, type BillingMe, type NotionInfo, type Preferences,
} from '../lib/api';
import { avatarUrl, displayName, signOut, useAuth } from '../lib/auth';
import { notifyExtensionNotionStatus, notifyExtensionPreferences, useExtensionInstalled } from '../lib/extension';
import { LANGUAGES } from '../lib/languages';
import { Link, useRouter } from '../lib/router';
import { useTheme, type ThemeChoice } from '../lib/theme';

const SECTIONS = [
  ['account', t('Account')], ['plan', t('Plan & usage')], ['credits', t('Credits')], ['appearance', t('Appearance')], ['summaries', t('Summaries & language')],
  ['slides', t('Slides')], ['connections', t('Connections')], ['extension', t('Extension')], ['danger', t('Delete account')],
] as const;

const THEME_TILES: { id: ThemeChoice; name: string; bg: string; side: string; line: string }[] = [
  { id: 'light', name: t('Light'), bg: '#FAF8F3', side: '#FFFFFF', line: '#E2DDD1' },
  { id: 'dark', name: t('Dark'), bg: '#14151A', side: '#22232A', line: '#3A3B42' },
  { id: 'system', name: t('Match my device'), bg: 'linear-gradient(90deg, #FAF8F3 50%, #14151A 50%)', side: '#E9E5DC', line: '#9A9AA0' },
];
const VIDEO_TYPES: { id: Preferences['video_summary_type']; name: string; desc: string }[] = [
  { id: 'quick', name: t('Quick'), desc: t('The main points in a few lines.') },
  { id: 'detailed', name: t('Detailed'), desc: t('Key points with clickable timestamps.') },
  { id: 'transcript', name: t('Walk-through'), desc: t('Section by section, in video order.') },
];

export function PreferencesPage() {
  const { session } = useAuth();
  const { navigate } = useRouter();
  const [theme, setTheme] = useTheme();
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [me, setMe] = useState<BillingMe | null>(null);
  const credits = useCredits();
  const [notion, setNotion] = useState<NotionInfo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | null>(null);
  const [typed, setTyped] = useState('');
  const installed = useExtensionInstalled();
  const notionHandoffHandled = useRef(false);

  useEffect(() => {
    getPreferences().then((p) => { setPrefs(p); setLoaded(true); }).catch((e) => { setError(e); setLoaded(true); });
    getBillingMe().then(setMe).catch(() => undefined);
    void refreshCredits();
    const params = new URLSearchParams(window.location.search);
    const isHandoff = params.get('handoff') === '1';
    const wantsNotionConnect = params.get('connect') === 'notion';
    const notionConnected = params.get('notion_connected');
    const notionError = params.get('notion_error');

    if (notionConnected) toast(t('Notion is connected. Export any summary or notes to it.'));
    else if (notionError) toast(t('The Notion connection was cancelled.'));

    getNotion()
      .then((info) => {
        setNotion(info);
        if (notionConnected || notionError) {
          if (session?.user.id) void notifyExtensionNotionStatus(session.user.id, info, isHandoff);
          return;
        }
        if (wantsNotionConnect && isHandoff && !notionHandoffHandled.current) {
          notionHandoffHandled.current = true;
          if (info.connected) {
            if (session?.user.id) void notifyExtensionNotionStatus(session.user.id, info, true);
          } else {
            void connectNotion()
              .then((r) => {
                if (r.authorize_url) window.location.assign(r.authorize_url);
              })
              .catch((e) => setError(e));
          }
        }
      })
      .catch(() => setNotion({ connected: false }));

    // Back from Whop's checkout: the webhook may land a moment after the buyer does.
    const back = params.get('checkout');
    if (back) {
      toast(back === 'credits' ? t('Thanks! Your credits are on the way.') : t('Thanks! Your plan is being set up.'));
      forgetPlan();
      window.history.replaceState(null, '', `/preferences#${back === 'credits' ? 'credits' : 'plan'}`);
      [2_000, 6_000, 15_000].forEach((ms) => window.setTimeout(() => { void refreshCredits(); getBillingMe().then(setMe).catch(() => undefined); }, ms));
    }
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView({ block: 'start' });
  }, [loaded]);

  // Each change saves at once; on failure the old value comes back.
  const update = async (patch: Partial<Preferences>) => {
    const before = prefs;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try {
      const saved = { ...DEFAULT_PREFERENCES, ...(await savePreferences(next)) };
      setPrefs(saved);
      if (session?.user.id) void notifyExtensionPreferences(session.user.id, saved);
      toast('Saved');
    } catch (e) {
      setPrefs(before);
      setError(e);
    }
  };

  const doCancel = async () => {
    setConfirm(null);
    try {
      await cancelPlan();
      forgetPlan();
      setMe(await getBillingMe());
      toast('Your plan will end at the close of this period.');
    } catch (e) { setError(e); }
  };
  const doDelete = async () => {
    try {
      await deleteAccount();
      await signOut();
      navigate('/', { replace: true });
    } catch (e) { setError(e); setConfirm(null); }
  };
  const doNotion = async () => {
    try {
      if (notion?.connected) {
        await disconnectNotion();
        setNotion({ connected: false });
        if (session?.user.id) void notifyExtensionNotionStatus(session.user.id, { connected: false }, false);
        return;
      }
      const r = await connectNotion();
      if (r.authorize_url) window.location.assign(r.authorize_url);
    } catch (e) { setError(e); }
  };

  const name = displayName(session);
  const avatar = avatarUrl(session);
  const ends = me?.period_end ? formatDate(me.period_end, { month: 'short', day: 'numeric' }) : '';

  return (
    <main className="main glow-tr">
      <div className="page">
        <div>
          <h1 className="page-title">{t("Preferences")}<span className="dot">.</span></h1>
          <p className="page-lede" style={{ marginTop: 12 }}>{(EXTENSION_LIVE ? t('Saved to your account, so the web app and the extension always match.') : t('Saved to your account, so they follow you to every device.'))}</p>
        </div>
        <ErrorNote error={error} />
        <div className="prefs">
          <nav className="prefs-nav" aria-label={t("Sections")}>
            {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
          </nav>
          <div className="prefs-main">
            <section className="section" id="account">
              <div className="row">
                <span className="avatar" style={{ flex: '0 0 48px', height: 48, fontSize: 18 }}>{avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : name.slice(0, 1).toUpperCase()}</span>
                <div className="grow"><b>{name}</b><span className="sub">{session?.user.email} · {t('signed in with Google')}</span></div>
                <button className="btn" onClick={() => void signOut().then(() => navigate('/'))}>{t("Sign out")}</button>
              </div>
            </section>

            <section className="section plan-section" id="plan">
              <div className="row">
                <div className="grow">
                  <h2>{t('Plan & usage')}</h2>
                  <span className="sub">{me ? `${t('{plan} plan', { plan: me.plan.name })}${me.plan.id === 'free' ? '' : me.cancel_at_period_end ? ` · ${t('ends {date}', { date: ends })}` : ends ? ` · ${t('renews {date}', { date: ends })}` : ''}` : t('Loading…')}</span>
                </div>
                <Link to="/pricing" className="btn primary">{t("See plans")}</Link>
                {me?.subscription?.manage_url && <a className="btn" href={me.subscription.manage_url} target="_blank" rel="noreferrer">{t("Billing")}</a>}
              </div>
              {credits && (
                <div className="chips">
                  {[
                    t('{credits} left', { credits: creditsText(credits.balance) }),
                    credits.plan.limit !== null ? t('{left} of {limit} this month', { left: formatNumber(credits.plan.remaining ?? 0), limit: formatNumber(credits.plan.limit) }) : null,
                    credits.extra - (credits.welcome?.remaining ?? 0) > 0 ? t('{n} bought, never expire', { n: formatNumber(credits.extra - (credits.welcome?.remaining ?? 0)) }) : null,
                    credits.welcome ? t('{n} free welcome credits', { n: formatNumber(credits.welcome.remaining) }) : null,
                  ].filter(Boolean).map((text) => (
                    <span key={text} className="chip sm" style={{ background: 'var(--inverse-2)', borderColor: 'var(--inverse-2)', color: 'var(--inverse-ink)', pointerEvents: 'none' }}>{text}</span>
                  ))}
                </div>
              )}
              {me?.can_cancel && !me.cancel_at_period_end && <button className="btn" style={{ alignSelf: 'flex-start', background: 'transparent', color: 'var(--inverse-ink)', borderColor: 'var(--inverse-muted)' }} onClick={() => setConfirm('cancel')}>{t("Cancel plan")}</button>}
            </section>

            <section className="section" id="credits">
              <div><h2>{t('Credits')}</h2><span className="sub">{t('Every AI action uses credits. Your plan refills each month; credits you buy never expire.')}</span></div>
              {credits && credits.packs.length > 0 && <CreditPacks packs={credits.packs} signedIn={Boolean(session)} onSignIn={() => navigate('/login?next=/preferences%23credits')} />}
              <b style={{ marginTop: 6 }}>{t('Recent activity')}</b>
              <CreditHistory />
            </section>

            <section className="section" id="appearance">
              <div><h2>{t("Appearance")}</h2><span className="sub">{t("Applies to this browser.")}</span></div>
              <div className="row" style={{ alignItems: 'center' }}>
                <div className="grow"><b>{t('App language')}</b><span className="sub">{t('Menus, buttons and pages. The language Noetix writes summaries in is under Summaries.')}</span></div>
                <LanguagePicker />
              </div>
              <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                {THEME_TILES.map((t) => (
                  <button key={t.id} className={`theme-tile${theme === t.id ? ' on' : ''}`} onClick={() => setTheme(t.id)} aria-pressed={theme === t.id}>
                    <span className="pv" style={{ background: t.bg }}><span style={{ width: 28, borderRadius: 6, background: t.side }} /><span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6 }}><span style={{ height: 6, width: '70%', borderRadius: 3, background: t.line }} /><span style={{ height: 6, width: '45%', borderRadius: 3, background: t.line }} /><span style={{ height: 6, width: 18, borderRadius: 3, background: '#1F5FF3' }} /></span></span>
                    <b style={{ padding: '0 4px' }}>{t.name}</b>
                  </button>
                ))}
              </div>
            </section>

            <section className="section" id="summaries">
              <h2>{t('Summaries & language')}</h2>
              <div className="row">
                <label htmlFor="lang" className="grow"><b>{t("Answer language")}</b><span className="sub">{t("“Same as the source” answers in the language of the video or document.")}</span></label>
                <select id="lang" className="select" value={prefs.language} onChange={(e) => void update({ language: e.target.value as Preferences['language'] })} disabled={!loaded}>
                  {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.id === 'auto' ? t('Auto — match the source') : l.label}</option>)}
                </select>
              </div>
              <div className="divider" />
              <b>{t("Video summaries")}</b>
              <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
                {VIDEO_TYPES.map((s) => (
                  <button key={s.id} className={`radio-card${prefs.video_summary_type === s.id ? ' on' : ''}`} onClick={() => void update({ video_summary_type: s.id })} aria-pressed={prefs.video_summary_type === s.id} disabled={!loaded}>
                    <b>{s.name}</b><small>{s.desc}</small>
                  </button>
                ))}
              </div>
              <div className="row">
                <span className="grow"><b>{t("PDF and web page summaries")}</b></span>
                <div className="seg" style={{ flex: '0 1 260px' }}>
                  {(['quick', 'detailed'] as const).map((k) => <button key={k} aria-pressed={prefs.webpage_summary_type === k} onClick={() => void update({ webpage_summary_type: k })} disabled={!loaded}>{k === 'quick' ? t('Quick') : t('Detailed')}</button>)}
                </div>
              </div>
              <div className="row">
                <span className="grow"><b>{t("Open videos on")}</b></span>
                <div className="seg" style={{ flex: '0 1 360px' }}>
                  {(['summary', 'notes', 'chat'] as const).map((k) => <button key={k} aria-pressed={prefs.default_tab === k} onClick={() => void update({ default_tab: k })} disabled={!loaded}>{k === 'summary' ? t('Summary') : k === 'notes' ? t('Notes') : t('Chat')}</button>)}
                </div>
              </div>
            </section>

            <section className="section" id="slides">
              <h2>{t("Slides")}</h2>
              <div className="row">
                <span className="grow"><b>{t("Deck length")}</b></span>
                <div className="seg" style={{ flex: '0 1 380px' }}>
                  {LENGTHS.map((l) => <button key={l} aria-pressed={prefs.slide_length === l} onClick={() => void update({ slide_length: l })} disabled={!loaded}>{l === 'short' ? t('Short') : l === 'standard' ? t('Standard') : t('Detailed')} · {LENGTH_SLIDES[l]}</button>)}
                </div>
              </div>
              <div className="row">
                <label htmlFor="slide-theme" className="grow"><b>{t("Theme")}</b><span className="sub">{t('Used for new decks; you can switch on every deck.')}</span></label>
                <select id="slide-theme" className="select" value={prefs.slide_theme ?? ''} onChange={(e) => void update({ slide_theme: (e.target.value || null) as ThemeId | null })} disabled={!loaded}>
                  <option value="">{t("Ask me each time")}</option>
                  {THEMES.map((t) => <option key={t} value={t}>{THEME_INFO[t].name}</option>)}
                </select>
              </div>
            </section>

            <section className="section" id="connections">
              <h2>{t("Connections")}</h2>
              <div className="row">
                <span className="avatar" style={{ borderRadius: 10, background: 'var(--surface-2)', color: 'var(--ink)' }}>N</span>
                <div className="grow"><b>{t("Notion")}</b><span className="sub">{notion?.connected ? (notion.workspace_name ? t('Connected to {workspace}.', { workspace: notion.workspace_name }) : t('Connected.')) : t('Send notes and summaries to a Notion page.')}</span></div>
                <button className={`btn${notion?.connected ? '' : ' dark'}`} onClick={() => void doNotion()} disabled={!notion}>{notion?.connected ? t('Disconnect') : t('Connect')}</button>
              </div>
              <div className="divider" />
              <div className="row">
                <span className="avatar" style={{ borderRadius: 10, background: '#EEEAFB', color: '#6D4AFF' }}>O</span>
                <div className="grow"><b>{t("Obsidian")}</b><span className="sub">{t('Open a summary or note, choose Export, then Obsidian.')}</span></div>
              </div>
            </section>

            <section className="section" id="extension">
              <h2>{t("Extension")}</h2>
              {!EXTENSION_LIVE ? (
                <div className="row">
                  <div className="grow">
                    <b>{t('The Noetix extension is coming soon')}</b>
                    <span className="sub">{t('It will let you study any web page, with Noetix beside YouTube videos.')}</span>
                  </div>
                  <InstallButton size="sm" />
                </div>
              ) : (<>
              <div className="row">
                <div className="grow">
                  <b>{installed ? t('Installed in this browser') : installed === null ? t('Checking…') : t('Not installed in this browser')}</b>
                  <span className="sub">{t("Needed for web pages. Optional for YouTube and PDFs.")}</span>
                </div>
                {!installed && <InstallButton size="sm" />}
              </div>
              <div className="row">
                <div className="grow"><b>{t("Open the panel on YouTube")}</b><span className="sub">{t("Show Noetix next to a video as soon as it starts.")}</span></div>
                <button className="switch" role="switch" aria-checked={prefs.auto_open_youtube} aria-label={t("Open the panel on YouTube")} onClick={() => void update({ auto_open_youtube: !prefs.auto_open_youtube })} disabled={!loaded}><span /></button>
              </div>
              </>)}
            </section>

            <section className="section danger-section" id="danger">
              <div className="row">
                <div className="grow"><h2 style={{ color: 'var(--red-ink)' }}>{t("Delete account")}</h2><span className="sub">{t("Removes your library, notes and highlights. This can’t be undone.")}</span></div>
                <button className="btn danger" onClick={() => { setTyped(''); setConfirm('delete'); }}>{t("Delete account")}</button>
              </div>
            </section>
          </div>
        </div>
      </div>
      {confirm === 'cancel' && (
        <Modal title={t("Cancel your plan?")} onClose={() => setConfirm(null)}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>{t('You keep {plan} until {date}, then move to Free. Your library stays.', { plan: me?.plan.name ?? '', date: ends || t('the end of this period') })}</p>
          <div className="row"><button className="btn" onClick={() => setConfirm(null)}>{t("Keep my plan")}</button><button className="btn danger" onClick={() => void doCancel()}>{t("Cancel plan")}</button></div>
        </Modal>
      )}
      {confirm === 'delete' && (
        <Modal title={t("Delete your account?")} onClose={() => setConfirm(null)}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>{t("Everything is deleted: library, summaries, notes, highlights, chats and slides. Type DELETE to confirm.")}</p>
          <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t("Type DELETE to confirm")} autoFocus />
          <div className="row"><button className="btn" onClick={() => setConfirm(null)}>{t("Keep my account")}</button><button className="btn danger" disabled={typed !== 'DELETE'} onClick={() => void doDelete()}>{t("Delete forever")}</button></div>
        </Modal>
      )}
    </main>
  );
}
