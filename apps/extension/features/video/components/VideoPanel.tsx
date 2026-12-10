import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { getPreferences, type Preferences } from '../../../shared/api/api';
import { t } from '../../../shared/i18n';
import { LogoMark, Wordmark } from '../../../shared/ui/Logo';
import { IconPdf, IconSettings, IconUpload } from '../../../shared/ui/icons';
import { classifyPage, youtubeVideoId } from '../../../shared/utils/url';
import { AccountSettings } from '../../auth/components/AccountSettings';
import { getApiBase } from '../../auth/services/auth.service';
import { useActivePage } from '../../content/hooks/useActivePage';
import { CreditMeter } from '../../credits/components/Credits';
import { PdfPanel } from '../../pdf/components/PdfPanel';
import { openReaderHome } from '../../pdf/reader/reader-bridge';
import { WebPagePanel } from '../../webpage/components/WebPagePanel';
import { YouTubeWorkspace } from './YouTubeWorkspace';

/**
 * Top-level side panel host: detects the active tab source (YouTube, PDF, or web page)
 * and renders the matching Web v2 workspace, or an empty state with PDF Reader access.
 */
export function VideoPanel({ session }: { session: Session }) {
  const [page, setPage] = useActivePage();
  const [apiBase, setApiBase] = useState('');
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    void getApiBase().then(setApiBase);
    void getPreferences().then(setPrefs).catch(() => undefined);
  }, [session.user.id]);

  if (page?.type === 'pdf') {
    return (
      <PdfPanel
        page={page}
        session={session}
        apiBase={apiBase}
        outputLanguage={prefs?.language ?? 'auto'}
        summaryType={prefs?.webpage_summary_type ?? 'detailed'}
      />
    );
  }

  if (page?.type === 'webpage') {
    return (
      <WebPagePanel
        page={page}
        session={session}
        apiBase={apiBase}
        outputLanguage={prefs?.language ?? 'auto'}
        summaryType={prefs?.webpage_summary_type ?? 'detailed'}
        onPdfDetected={() => setPage((cur) => (cur ? { ...classifyPage(cur.url, cur.title), type: 'pdf' } : cur))}
      />
    );
  }

  const videoId = page?.type === 'youtube' ? youtubeVideoId(page.url) : null;
  if (videoId && page) {
    return <YouTubeWorkspace key={videoId} videoId={videoId} pageTitle={page.title} session={session} />;
  }

  return (
    <div className="ext-sidepanel">
      <header className="ext-topbar">
        <span className="ext-brand">
          <LogoMark size={22} />
          <Wordmark />
        </span>
        <div className="ext-topbar-actions">
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => openReaderHome()}
            title={t('Open PDF Reader')}
            aria-label={t('Open PDF Reader')}
          >
            <IconUpload size={15} />
          </button>
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => setSettingsOpen(true)}
            title={t('Preferences')}
            aria-label={t('Preferences')}
          >
            <IconSettings size={15} />
          </button>
        </div>
      </header>

      <main className="ext-empty-state">
        <span className="study-icon">
          <IconPdf size={26} />
        </span>
        <h2>{t('Open a video, PDF or page')}</h2>
        <p>{t('Visit a YouTube video or web page, or drop a PDF into the Noetix PDF Reader to start studying.')}</p>
        <button type="button" className="btn primary" onClick={() => void openReaderHome()}>
          <IconUpload size={16} />
          {t('Open PDF Reader')}
        </button>
      </main>

      <footer className="ext-foot">
        <CreditMeter collapsed onOpenAccount={() => setSettingsOpen(true)} />
      </footer>

      <AccountSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} session={session} />
    </div>
  );
}
