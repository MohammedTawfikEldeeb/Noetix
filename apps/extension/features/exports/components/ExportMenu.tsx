import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import type { ExportContentType, ExportDestination } from '../services/markdown-export';

export function ExportMenu({ contentType, disabled, exporting, onExport }: {
  contentType: ExportContentType;
  disabled: boolean;
  exporting: ExportDestination | null;
  onExport: (destination: ExportDestination, contentType: ExportContentType) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<'bottom-left' | 'bottom-right' | 'top-left' | 'top-right'>('bottom-left');

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const dropdownWidth = 195;
    const spaceRight = window.innerWidth - rect.left;
    const spaceBottom = window.innerHeight - rect.bottom;

    const isHorizontalRight = spaceRight < dropdownWidth;
    const isVerticalTop = spaceBottom < 135 && rect.top > 135;

    if (isVerticalTop) {
      setPlacement(isHorizontalRight ? 'top-right' : 'top-left');
    } else {
      setPlacement(isHorizontalRight ? 'bottom-right' : 'bottom-left');
    }
  }, [isOpen]);

  return (
    <div className="export-menu" ref={menuRef}>
      <button
        className="export-trigger"
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        disabled={disabled || exporting !== null}
        title="Export options"
      >
        {exporting ? <span className="export-spinner" /> : <Download size={13} />}
        <span>{exporting ? 'Exporting…' : 'Export'}</span>
        <ChevronDown size={12} className={`export-chevron ${isOpen ? 'is-open' : ''}`} />
      </button>

      {isOpen && (
        <div className={`export-options placement-${placement}`} role="menu" aria-label="Export options">
          <div className="export-menu-header">Export to</div>
          <button
            type="button"
            className="export-option-item"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              onExport('obsidian', contentType);
            }}
            disabled={exporting !== null}
          >
            <div className="export-icon-wrap obsidian">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
              </svg>
            </div>
            <div className="export-text-wrap">
              <span className="export-option-title">Obsidian</span>
              <span className="export-option-desc">Markdown (.md)</span>
            </div>
          </button>

          <button
            type="button"
            className="export-option-item"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              onExport('notion', contentType);
            }}
            disabled={exporting !== null}
          >
            <div className="export-icon-wrap notion">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.55c-.42-.326-.98-.7-2.053-.606L3.107 1.97c-.466.046-.56.326-.373.513l1.725 1.725zm.84 3.73v13.57c0 .746.42 1.026 1.213.98l13.495-.793c.793-.047.886-.606.886-1.166V7.054c0-.56-.28-.84-.746-.793l-14.1 1.026c-.513.047-.748.28-.748.651zm12.368 1.4c.093.42 0 .84-.42.886l-.7.14v8.396c-.466.28-.933.42-1.353.42-.7 0-.933-.233-1.493-.933l-4.293-6.577v6.623l1.4.327c.093.42 0 .84-.42.886l-3.266.187c-.093-.42 0-.84.42-.886l.84-.187V9.76l-1.073-.14c-.093-.42 0-.84.42-.886l3.406-.233 4.48 6.717V9.434l-1.073-.14c-.094-.42 0-.84.42-.886l3.266-.187z" />
              </svg>
            </div>
            <div className="export-text-wrap">
              <span className="export-option-title">Notion</span>
              <span className="export-option-desc">Save to workspace</span>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
