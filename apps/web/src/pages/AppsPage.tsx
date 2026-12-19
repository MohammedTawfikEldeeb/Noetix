import { useState } from 'react';
import { t } from '../i18n';
import { linkNotion, unlinkNotion, useNotion } from '../lib/notion';
import { Link } from '../lib/router';
import { MARKS } from '../components/ExportDialog';
import { ErrorNote, toast } from '../components/ui';

/** The apps Noetix sends notes to: Notion (linked to the account) and Obsidian (on this device). */
export function AppsPage() {
  const notion = useNotion();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const toggle = async () => {
    setError(null);
    setBusy(true);
    try {
      if (notion?.connected) {
        await unlinkNotion();
        toast(t('Notion is disconnected.'));
      } else if (await linkNotion()) {
        toast(t('Notion is connected. Export any summary or notes to it.'));
      }
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  };

  return (
    <main className="main glow-tr">
      <div className="page study-page">
        <header>
          <h1 className="page-title">{t('Apps')}<span className="dot">.</span></h1>
          <p className="page-lede" style={{ marginTop: 12 }}>{t('Send your summaries, notes and highlights to the apps you keep your studies in. Open any video or PDF and choose Export.')}</p>
        </header>
        <ErrorNote error={error} />
        <div className="apps-grid">
          <section className="app-card">
            <div className="app-card-head">
              <span className="ed-mark notion">{MARKS.notion}</span>
              <div className="grow">
                <b>Notion</b>
                <span className={`app-status${notion?.connected ? ' on' : ''}`}>
                  <i aria-hidden="true" />
                  {notion === null ? t('Checking…') : notion.connected ? (notion.workspace_name ? t('Connected to {workspace}', { workspace: notion.workspace_name }) : t('Connected')) : t('Not connected')}
                </span>
              </div>
            </div>
            <p>{t('Each export becomes a page in your Notion workspace, with the summary, notes and highlights you pick.')}</p>
            <button type="button" className={`btn${notion?.connected ? '' : ' primary'}`} disabled={busy || notion === null} onClick={() => void toggle()}>
              {busy ? <span className="spinner" /> : null}{notion?.connected ? t('Disconnect') : t('Connect Notion')}
            </button>
          </section>
          <section className="app-card">
            <div className="app-card-head">
              <span className="ed-mark obsidian">{MARKS.obsidian}</span>
              <div className="grow">
                <b>Obsidian</b>
                <span className="app-status local"><i aria-hidden="true" />{t('On this device')}</span>
              </div>
            </div>
            <p>{t('Nothing to connect. Obsidian keeps your vault on your computer, so Noetix copies the note and opens Obsidian to save it there.')}</p>
            <Link to="/library" className="btn">{t('Pick something to export')}</Link>
          </section>
        </div>
      </div>
    </main>
  );
}
