import { useEffect, useState } from 'react';
import { Modal } from '../components/ui';
import { t } from '../i18n';
import type { ExportedVideo } from './videoExport';

const stay = () => undefined;

/** On a phone: the finished video, to hear at once and to save where the phone keeps its videos. */
export function VideoReady({ video, onClose }: { video: ExportedVideo; onClose: () => void }) {
  const [url] = useState(() => URL.createObjectURL(video.blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const { voiced, parts, way } = video.sound;
  const [file] = useState(() => new File([video.blob], video.filename, { type: video.blob.type }));
  const shares = Boolean(navigator.canShare?.({ files: [file] }));
  const save = () => {
    if (shares) { void navigator.share({ files: [file] }).catch(() => undefined); return; }
    const link = document.createElement('a');
    link.href = url;
    link.download = video.filename;
    link.click();
  };
  return (
    // It took minutes to make: a tap beside it does not throw it away.
    <Modal title={t('Your video is ready')} onClose={stay}>
      <video className="board-ready-video" src={url} controls playsInline preload="metadata" />
      {voiced > 0
        ? <p className="board-ready-note">{t('Voice in {n} of {total} parts.', { n: voiced, total: parts })} {t('No sound? Turn off silent mode and turn the volume up.')}</p>
        : <p className="board-ready-note bad" role="alert">{t('This video has no sound: the voice could not be loaded.')}</p>}
      <div className="row" style={{ gap: 8 }}>
        {/* How the sound was made, for a screenshot sent to support. */}
        <small className="board-ready-code" dir="ltr">{`${voiced}/${parts} ${way}`}</small>
        <button type="button" className="btn" onClick={onClose}>{t('Close')}</button>
        <button type="button" className="btn primary" onClick={save}>{shares ? t('Save or share') : t('Download video')}</button>
      </div>
    </Modal>
  );
}
