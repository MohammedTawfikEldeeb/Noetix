import { useId, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Quote,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  cellsFromRow,
  containsArabic,
  extractDocumentTitle,
  isPureDivider,
  isTableDivider,
  parseSummarySections,
  renderInlineMarkdown,
  type SectionData,
  localizeHeading,
} from '../utils/summary-parser';

export {
  containsArabic,
  extractDocumentTitle,
  isPureDivider,
  parseSummarySections,
  renderInlineMarkdown,
};

type SectionVariant = 'overview' | 'takeaways' | 'closing' | 'chapters' | 'default';

function getSectionVariant(title: string): SectionVariant {
  const lower = title.toLowerCase();
  if (lower.includes('overview') || lower.includes('intro')) return 'overview';
  if (lower.includes('takeaway') || lower.includes('key point') || lower.includes('action')) return 'takeaways';
  if (
    lower.includes('nuance') ||
    lower.includes('caveat') ||
    lower.includes('conclusion') ||
    lower.includes('synthesis') ||
    lower.includes('final')
  ) {
    return 'closing';
  }
  if (lower.includes('chapter') || lower.includes('timeline') || lower.includes('transcript')) return 'chapters';
  return 'default';
}

function formatIndex(n: number): string {
  return String(n).padStart(2, '0');
}

export function SummarySectionRenderer({
  section,
  index,
  displayIndex,
  sectionDomId,
  onTimestamp,
  arabic = false,
}: {
  section: SectionData;
  /** Whether the summary as a whole is in Arabic. */
  arabic?: boolean;
  index: number;
  displayIndex?: number;
  sectionDomId?: string;
  onTimestamp?: (seconds: number) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const isSubsection = (section.level ?? 2) >= 3;
  const variant = isSubsection ? 'default' : getSectionVariant(section.title);
  const isTakeaways = variant === 'takeaways';
  const lines = section.lines;

  const bulletCount = lines.filter((l) => /^\s*[-*•+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)).length;

  function renderLines() {
    const nodes: ReactNode[] = [];
    let i = 0;
    let pendingSubGroup = false;
    let takeawayCounter = 0;

    while (i < lines.length) {
      const line = lines[i] ?? '';
      const nextLine = lines[i + 1];

      // Pure divider line inside section
      if (isPureDivider(line)) {
        if (i > 0 && i < lines.length - 1) {
          nodes.push(<hr className="summary-hr" key={`hr-${i}`} />);
        }
        i += 1;
        continue;
      }

      // Blockquote handling (> ...)
      if (/^\s*>\s?/.test(line)) {
        const quoteLines: string[] = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? '')) {
          quoteLines.push((lines[i] ?? '').replace(/^\s*>\s?/, '').trim());
          i += 1;
        }
        const quoteText = quoteLines.filter(Boolean).join(' ');
        if (quoteText) {
          nodes.push(
            <blockquote className="summary-blockquote" key={`bq-${i}`}>
              {renderInlineMarkdown(quoteText, `bq-${i}`, onTimestamp)}
            </blockquote>,
          );
        }
        pendingSubGroup = false;
        continue;
      }

      // Table handling
      if (line.includes('|') && nextLine && isTableDivider(nextLine)) {
        const headers = cellsFromRow(line);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i]?.includes('|')) {
          if (!isTableDivider(lines[i] ?? '')) {
            rows.push(cellsFromRow(lines[i] ?? ''));
          }
          i += 1;
        }

        const isTimeCol = (cIdx: number) => {
          const header = (headers[cIdx] ?? '').toLowerCase();
          if (/time|timestamp/i.test(header)) return true;
          return (
            rows.length > 0 &&
            rows.every((r) => {
              const val = (r[cIdx] ?? '').trim();
              return !val || /^[【\[]?(?:\d{1,3}:)?\d{1,3}:\d{2}[】\]]?$/.test(val);
            })
          );
        };

        nodes.push(
          <div className="summary-table-container" key={`table-${i}`}>
            <table className="summary-data-table">
              <thead>
                <tr>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className={isTimeCol(hIdx) ? 'summary-col-timestamp' : undefined}>
                      {renderInlineMarkdown(h, `th-${hIdx}`, onTimestamp)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className={isTimeCol(cIdx) ? 'summary-col-timestamp' : undefined}>
                        {renderInlineMarkdown(row[cIdx] ?? '', `td-${rIdx}-${cIdx}`, onTimestamp)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        pendingSubGroup = false;
        continue;
      }

      if (line.includes('|') && !nextLine) {
        i += 1;
        continue;
      }
      if (isTableDivider(line)) {
        i += 1;
        continue;
      }

      // Bullet / numbered item
      const bulletMatch = line.match(/^(\s*)(?:[-*•+]|\b)\s*(.+)$/);
      const isBulletChar = /^\s*[-*•+]\s+/.test(line);
      const numberMatch = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);

      if (isBulletChar || numberMatch) {
        const indentLength = (bulletMatch?.[1] ?? numberMatch?.[1] ?? '').length;
        const rawContent = isBulletChar ? line.replace(/^\s*[-*•+]\s+/, '') : (numberMatch?.[3] ?? '');
        const numberLabel = numberMatch?.[2];

        const isCategoryHeader = rawContent.trim().endsWith(':');
        const hasBoldHeader = /^\*\*[^*]+?\*\*:?/.test(rawContent.trim());
        const isNested = indentLength >= 2 || (pendingSubGroup && !hasBoldHeader && !isCategoryHeader);

        if (isCategoryHeader) {
          pendingSubGroup = true;
        } else if (hasBoldHeader) {
          pendingSubGroup = false;
        }

        if (!isNested) {
          takeawayCounter += 1;
        }

        const displayNum = numberLabel
          ? formatIndex(Number(numberLabel))
          : isTakeaways && !isNested
            ? formatIndex(takeawayCounter)
            : null;

        nodes.push(
          <div
            className={`summary-takeaway-item ${isNested ? 'is-nested' : ''} ${isCategoryHeader ? 'is-category-item' : ''} ${displayNum ? 'is-indexed' : ''}`.trim()}
            key={`item-${i}`}
          >
            <span className="summary-takeaway-indicator" aria-hidden="true">
              {displayNum ? (
                <span className="takeaway-num">{displayNum}</span>
              ) : isNested ? (
                <span className="takeaway-sub-dot" />
              ) : (
                <span className="takeaway-rule" />
              )}
            </span>
            <div className="summary-takeaway-text">
              {renderInlineMarkdown(rawContent, `bullet-${i}`, onTimestamp)}
            </div>
          </div>,
        );
        i += 1;
        continue;
      }

      // Normal paragraph
      const trimmed = line.trim();
      if (trimmed) {
        pendingSubGroup = false;
        nodes.push(
          <p className="summary-paragraph" key={`p-${i}`}>
            {renderInlineMarkdown(trimmed, `p-${i}`, onTimestamp)}
          </p>,
        );
      }
      i += 1;
    }

    return nodes;
  }

  if (isSubsection) {
    return (
      <div className="summary-subsection-block" id={sectionDomId}>
        <h4 className="summary-subsection-title">{localizeHeading(section.title, arabic)}</h4>
        <div className="summary-section-body">{renderLines()}</div>
      </div>
    );
  }

  const num = displayIndex ?? index + 1;

  return (
    <section
      id={sectionDomId}
      className={`summary-section-block section-${variant} ${collapsed ? 'is-collapsed' : ''}`.trim()}
    >
      <div
        className="summary-section-header"
        role="button"
        tabIndex={0}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setCollapsed((prev) => !prev);
          }
        }}
      >
        <div className="summary-section-title-wrap">
          <span className="summary-section-index">{formatIndex(num)}</span>
          <h3 className="summary-section-title">{localizeHeading(section.title, arabic)}</h3>
        </div>
        <span className="summary-section-rule" aria-hidden="true" />
        <div className="summary-section-meta">
          {isTakeaways && bulletCount > 0 && (
            <span className="summary-section-count">
              {bulletCount} {bulletCount === 1 ? 'note' : 'notes'}
            </span>
          )}
          <span className="summary-section-chevron" aria-hidden="true">
            {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </span>
        </div>
      </div>
      {!collapsed && <div className="summary-section-body">{renderLines()}</div>}
    </section>
  );
}

export function SummaryResponseCard({
  type = 'selection',
  selectedText,
  text,
  isStreaming = false,
  onDelete,
  onRegenerate,
  onTimestamp,
  className = '',
}: {
  type?: 'selection' | 'page' | 'video';
  selectedText?: string;
  text: string;
  isStreaming?: boolean;
  onDelete?: () => void;
  onRegenerate?: () => void;
  onTimestamp?: (seconds: number) => void;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [isQuoteExpanded, setIsQuoteExpanded] = useState(false);
  const cardId = useId().replace(/:/g, '');

  const isArabic = containsArabic(text || selectedText || '');

  const { title: docTitle, body: cleanBody } = extractDocumentTitle(text);
  const sections = parseSummarySections(cleanBody);
  const showShimmer = isStreaming && (!text || text.length < 15);

  // Compute top-level section numbering (skipping ### subsections from the main index)
  let topLevelCounter = 0;
  const annotatedSections = sections.map((sec, idx) => {
    const isSub = (sec.level ?? 2) >= 3;
    const displayIndex = isSub ? undefined : ++topLevelCounter;
    return {
      section: sec,
      idx,
      displayIndex,
      domId: `summary-${cardId}-sec-${idx}`,
    };
  });

  const tocItems = annotatedSections.filter((item) => item.displayIndex !== undefined);

  const wordCount = (text || '').trim().split(/\s+/).filter(Boolean).length;
  const readMinutes = Math.max(1, Math.ceil(wordCount / 200));

  const handleCopy = async () => {
    try {
      const copyContent = selectedText
        ? `Selected passage:\n"${selectedText}"\n\nSummary:\n${text}`
        : text;
      await navigator.clipboard.writeText(copyContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard API is blocked
    }
  };

  const scrollToSection = (domId: string) => {
    const el = document.getElementById(domId);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const kickerLabel =
    type === 'selection'
      ? 'PASSAGE BRIEF'
      : type === 'page'
        ? 'PAGE BRIEF'
        : 'VIDEO BRIEF';

  return (
    <article
      className={`summary-response-card summary-type-${type} ${isArabic ? 'is-rtl' : ''} ${className}`.trim()}
      dir={isArabic ? 'rtl' : 'ltr'}
      lang={isArabic ? 'ar' : undefined}
    >
      {/* Editorial Dossier Masthead */}
      <header className="summary-card-topbar">
        <div className="summary-masthead-meta">
          <span className="summary-kicker">
            <span className={`summary-kicker-dot ${isStreaming ? 'is-live' : ''}`} aria-hidden="true" />
            {kickerLabel}
          </span>
          {wordCount > 30 && (
            <span className="summary-read-time">
              {readMinutes} min · {wordCount} words
            </span>
          )}
        </div>

        <div className="summary-card-actions">
          {onRegenerate && (
            <button
              type="button"
              className="summary-action-btn"
              title="Regenerate summary"
              onClick={onRegenerate}
              disabled={isStreaming}
            >
              <RefreshCw size={11} className={isStreaming ? 'summary-spin' : ''} />
              <span>Regenerate</span>
            </button>
          )}

          <button
            type="button"
            className={`summary-action-btn ${copied ? 'is-copied' : ''}`}
            title="Copy summary"
            onClick={handleCopy}
            disabled={!text}
          >
            {copied ? (
              <>
                <Check size={11} />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy size={11} />
                <span>Copy</span>
              </>
            )}
          </button>

          {onDelete && (
            <button
              type="button"
              className="summary-action-btn is-delete"
              title="Remove summary"
              onClick={onDelete}
            >
              <Trash2 size={11} />
            </button>
          )}
        </div>
      </header>

      {/* Document Title Header */}
      {docTitle && (
        <div className="summary-doc-header">
          <h2 className="summary-doc-title">{docTitle}</h2>
        </div>
      )}

      {/* Selected Passage Quote */}
      {selectedText && (
        <div className="summary-source-quote-box">
          <div
            className="source-quote-header"
            onClick={() => setIsQuoteExpanded((prev) => !prev)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setIsQuoteExpanded((prev) => !prev);
              }
            }}
          >
            <div className="source-quote-title">
              <Quote size={10} className="quote-icon" />
              <span>SOURCE EXCERPT</span>
              <span className="source-quote-chars">{selectedText.length} chars</span>
            </div>
            {selectedText.length > 140 && (
              <button
                type="button"
                className="source-quote-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsQuoteExpanded((prev) => !prev);
                }}
              >
                {isQuoteExpanded ? (
                  <>
                    <span>Less</span>
                    <ChevronUp size={11} />
                  </>
                ) : (
                  <>
                    <span>More</span>
                    <ChevronDown size={11} />
                  </>
                )}
              </button>
            )}
          </div>
          <div className={`source-quote-content ${!isQuoteExpanded && selectedText.length > 140 ? 'is-clamped' : ''}`}>
            “{selectedText}”
          </div>
        </div>
      )}

      {/* Section Jump-Rail for multi-section briefs */}
      {!showShimmer && tocItems.length >= 3 && (
        <nav className="summary-toc-rail" aria-label="Summary sections">
          {tocItems.map((item) => (
            <button
              key={item.domId}
              type="button"
              className="summary-toc-chip"
              onClick={() => scrollToSection(item.domId)}
            >
              <span className="summary-toc-num">{formatIndex(item.displayIndex!)}</span>
              <span className="summary-toc-label">{item.section.title}</span>
            </button>
          ))}
        </nav>
      )}

      {/* Loading Skeleton */}
      {showShimmer ? (
        <div className="summary-loading-state">
          <div className="summary-loading-header">
            <span className="summary-pulse-dot" />
            <span>Composing study brief…</span>
          </div>
          <div className="summary-skeleton-container">
            <div className="summary-skeleton-bar bar-1" />
            <div className="summary-skeleton-bar bar-2" />
            <div className="summary-skeleton-bar bar-3" />
          </div>
        </div>
      ) : (
        <div className="summary-sections-wrap">
          {annotatedSections.map(({ section, idx, displayIndex, domId }) => (
            <SummarySectionRenderer
              arabic={isArabic}
              key={`${section.title}-${idx}`}
              section={section}
              index={idx}
              displayIndex={displayIndex}
              sectionDomId={domId}
              onTimestamp={onTimestamp}
            />
          ))}

          {isStreaming && (
            <div className="summary-streaming-indicator">
              <span className="summary-pulse-dot" />
              <span>Writing brief…</span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
