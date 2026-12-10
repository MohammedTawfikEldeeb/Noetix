import { BRAND_MAX } from '@noetix/slides';
import { useRef, useState } from 'react';
import { t } from '../../../shared/i18n';
import { IconUpload, IconX } from '../../../shared/ui/icons';
import { logoFromFile, type BrandKit } from '../../../shared/utils/brand-kit';

const SWATCHES = ['#1f5ff3', '#0f766e', '#16a34a', '#d97706', '#dc2626', '#db2777', '#7c3aed', '#0f172a'];

/** Name, organization, logo and brand color: the identity a deck carries. */
export function BrandFields({
  kit,
  onChange,
  disabled,
}: {
  kit: BrandKit;
  onChange: (k: BrandKit) => void;
  disabled?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const [reading, setReading] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setProblem('');
    setReading(true);
    try {
      onChange({ ...kit, logo: await logoFromFile(file) });
    } catch (cause) {
      setProblem(cause instanceof Error ? t(cause.message) : t('Could not use that image.'));
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="brand-fields">
      <div className="brand-logo">
        <span className="field-label">{t('Organization logo')}</span>
        {kit.logo ? (
          <div className="logo-preview">
            <img src={kit.logo} alt={t('Your logo')} />
            <div className="logo-actions">
              <button type="button" className="btn sm" onClick={() => fileRef.current?.click()} disabled={disabled}>
                {t('Change')}
              </button>
              <button
                type="button"
                className="icon-btn sm"
                aria-label={t('Remove the logo')}
                onClick={() => onChange({ ...kit, logo: '' })}
                disabled={disabled}
              >
                <IconX size={14} />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="logo-drop"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void pick(e.dataTransfer.files[0]);
            }}
            disabled={disabled || reading}
          >
            {reading ? <span className="spinner" /> : <IconUpload size={18} />}
            <b>{reading ? t('Reading…') : t('Upload your logo')}</b>
            <small>{t('PNG, JPG or SVG · shown on the cover and every slide')}</small>
          </button>
        )}
        {problem && <small className="logo-problem">{problem}</small>}
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          hidden
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <div className="brand-text">
        <label className="field">
          {t('Presenter name')}
          <input
            className="input"
            value={kit.name}
            placeholder={t('Your name')}
            onChange={(e) => onChange({ ...kit, name: e.target.value })}
            maxLength={80}
            disabled={disabled}
          />
        </label>
        <label className="field">
          {t('Organization')}
          <input
            className="input"
            value={kit.org}
            placeholder={t('University, school or company')}
            onChange={(e) => onChange({ ...kit, org: e.target.value })}
            maxLength={BRAND_MAX}
            disabled={disabled}
          />
        </label>
        <div className="field">
          <span>{t('Brand color')}</span>
          <div className="swatch-row" role="group" aria-label={t('Brand color')}>
            <button
              type="button"
              className={`swatch theme${kit.accent ? '' : ' on'}`}
              onClick={() => onChange({ ...kit, accent: '' })}
              disabled={disabled}
              title={t('Use the theme’s own color')}
            >
              {t('Theme')}
            </button>
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch${kit.accent.toLowerCase() === c ? ' on' : ''}`}
                style={{ background: c }}
                onClick={() => onChange({ ...kit, accent: c })}
                disabled={disabled}
                aria-label={t('Color {c}', { c })}
              />
            ))}
            <label
              className={`swatch custom${kit.accent && !SWATCHES.includes(kit.accent.toLowerCase()) ? ' on' : ''}`}
              style={kit.accent && !SWATCHES.includes(kit.accent.toLowerCase()) ? { background: kit.accent } : undefined}
              title={t('Pick any color')}
            >
              <input
                type="color"
                value={kit.accent || '#1f5ff3'}
                onChange={(e) => onChange({ ...kit, accent: e.target.value })}
                disabled={disabled}
                aria-label={t('Pick any color')}
              />
              {!(kit.accent && !SWATCHES.includes(kit.accent.toLowerCase())) && '+'}
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
