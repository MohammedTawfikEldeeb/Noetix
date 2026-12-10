import { t } from '../i18n';

/** The server reports progress in English; its fixed messages are shown in the app's language. */
export function serverStage(message: string): string {
  const parts = /^Reading in parts… (\d+) of (\d+)$/.exec(message);
  if (parts) return t('Reading in parts… {done} of {total}', { done: parts[1]!, total: parts[2]! });
  const known: Record<string, string> = {
    'Reading the video…': t('Reading the video…'),
    'Reading the page…': t('Reading the page…'),
    'Reading the document…': t('Reading the document…'),
    'Designing your slides…': t('Designing your slides…'),
    'Writing your questions…': t('Writing your questions…'),
    'Writing your cards…': t('Writing your cards…'),
  };
  return known[message] ?? message;
}

/** How far a generation is: reading the source first, then one step per item written. */
export function GenProgress({
  stage,
  made,
  total,
  label,
}: {
  stage: string;
  made: number;
  total: number;
  label: (done: number, total: number) => string;
}) {
  const share = made > 0 ? 12 + 83 * Math.min(made / total, 1) : 4;
  const pct = Math.round(Math.min(share, 98));
  return (
    <div className="deck-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={stage}>
      <div className="deck-progress-head">
        <span>{stage}</span>
        <b>{made > 0 ? label(made, total) : `${pct}%`}</b>
      </div>
      <div className="deck-progress-track">
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
