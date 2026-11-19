import { useState, type ReactNode } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Copy,
  FileText,
  Layers,
  Lightbulb,
  ListChecks,
  ListVideo,
  Quote,
  RefreshCw,
  Sparkles,
  Trash2,
  WandSparkles,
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
} from '../utils/summary-parser';

export {
  containsArabic,
  extractDocumentTitle,
  isPureDivider,
  parseSummarySections,
  renderInlineMarkdown,
};

function getSectionIcon(title: string) {
  const lower = title.toLowerCase();
  if (lower.includes('overview') || lower.includes('intro')) return Compass;
  if (lower.includes('summary')) return BookOpen;
  if (lower.includes('takeaway') || lower.includes('point') || lower.includes('action')) return ListChecks;
  if (lower.includes('when') || lower.includes('trigger') || lower.includes('timing') || lower.includes('time')) return Clock;
  if (lower.includes('how') || lower.includes('process') || lower.includes('mechanism') || lower.includes('step')) return Layers;
  if (lower.includes('evidence') || lower.includes('example') || lower.includes('detail')) return Sparkles;
  if (lower.includes('nuance') || lower.includes('conclusion') || lower.includes('final')) return CheckCircle2;
  if (lower.includes('insight') || lower.includes('idea')) return Lightbulb;
  if (lower.includes('chapter') || lower.includes('transcript') || lower.includes('breakdown') || lower.includes('timeline')) return ListVideo;
  return FileText;
}

export function SummarySectionRenderer({
  section,
  index: _index,
  onTimestamp,
}: {
  section: SectionData;
  index: number;
  onTimestamp?: (seconds: number) => void;
}) {
  const Icon = getSectionIcon(section.title);
  const isTakeaways = /takeaway|point|when|trigger|action/i.test(section.title);
  const lines = section.lines;

  // Count bullets if takeaways or list section
  const bulletCount = lines.filter((l) => /^\s*[-*•+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)).length;

  function renderLines() {
    const nodes: ReactNode[] = [];
    let i = 0;
    let pendingSubGroup = false;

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

      // Bullet item
      const bulletMatch = line.match(/^(\s*)(?:[-*•+]|\b)\s*(.+)$/);
      const isBulletChar = /^\s*[-*•+]\s+/.test(line);
      const numberMatch = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);

      if (isBulletChar || numberMatch) {
        const indentLength = (bulletMatch?.[1] ?? numberMatch?.[1] ?? '').length;
        const rawContent = isBulletChar ? line.replace(/^\s*[-*•+]\s+/, '') : (numberMatch?.[3] ?? '');
        const numberLabel = numberMatch?.[2];

        // Detect if this bullet introduces a sub-category (ends with colon)
        const isCategoryHeader = rawContent.trim().endsWith(':');
        const hasBoldHeader = /^\*\*[^*]+?\*\*:?/.test(rawContent.trim());

        // An item is nested if it has indentation >= 2 spaces, OR if it has no bold label following a category header
        const isNested = indentLength >= 2 || (pendingSubGroup && !hasBoldHeader && !isCategoryHeader);

        if (isCategoryHeader) {
          pendingSubGroup = true;
        } else if (hasBoldHeader) {
          pendingSubGroup = false;
        }

        nodes.push(
          <div
            className={`summary-takeaway-item ${isNested ? 'is-nested' : ''} ${isCategoryHeader ? 'is-category-item' : ''}`}
            key={`item-${i}`}
          >
            <span className="summary-takeaway-indicator">
              {numberLabel ? (
                <span className="takeaway-num">{numberLabel}</span>
              ) : isNested ? (
                <span className="takeaway-sub-dot" />
              ) : (
                <span className="takeaway-dot" />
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

  return (
    <div className={`summary-section-block ${isTakeaways ? 'section-takeaways' : ''}`}>
      <div className="summary-section-header">
        <div className="summary-section-title-wrap">
          <span className="summary-section-icon">
            <Icon size={13} />
          </span>
          <h3 className="summary-section-title">{section.title}</h3>
        </div>
        {isTakeaways && bulletCount > 0 && (
          <span className="summary-section-pill">
            {bulletCount} {bulletCount === 1 ? 'point' : 'points'}
          </span>
        )}
      </div>
      <div className="summary-section-body">{renderLines()}</div>
    </div>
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

  const isArabic = containsArabic(text || selectedText || '');

  // Extract document title (if present at top) so it isn't rendered as a hollow card
  const { title: docTitle, body: cleanBody } = extractDocumentTitle(text);
  const sections = parseSummarySections(cleanBody);
  const showShimmer = isStreaming && (!text || text.length < 15);

  // Word count and reading time estimate
  const wordCount = (text || '').trim().split(/\s+/).filter(Boolean).length;
  const readMinutes = Math.max(1, Math.ceil(wordCount / 180));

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

  const badgeLabel =
    type === 'selection'
      ? 'Passage Summary'
      : type === 'page'
      ? 'Page Summary'
      : 'Video Summary';

  return (
    <article
      className={`summary-response-card ${isArabic ? 'is-rtl' : ''} ${className}`.trim()}
      dir={isArabic ? 'rtl' : 'ltr'}
      lang={isArabic ? 'ar' : undefined}
    >
      {/* Card Top Action Bar */}
      <div className="summary-card-topbar">
        <div className="summary-badge-group">
          <div className="summary-card-badge">
            <WandSparkles size={11} className="summary-badge-icon" />
            <span>{badgeLabel}</span>
            {isStreaming && <span className="summary-live-dot" title="Generating…" />}
          </div>
          {wordCount > 40 && (
            <span className="summary-read-time">{readMinutes} min read</span>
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
      </div>

      {/* Document Title Header */}
      {docTitle && (
        <div className="summary-doc-header">
          <h2 className="summary-doc-title">{docTitle}</h2>
        </div>
      )}

      {/* Selected Passage */}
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
              <Quote size={11} className="quote-icon" />
              <span>SOURCE PASSAGE</span>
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

      {/* Loading Skeleton */}
      {showShimmer ? (
        <div className="summary-loading-state">
          <div className="summary-loading-header">
            <span className="summary-pulse-dot" />
            <span>Analyzing content & generating summary…</span>
          </div>
          <div className="summary-skeleton-container">
            <div className="summary-skeleton-bar bar-1" />
            <div className="summary-skeleton-bar bar-2" />
            <div className="summary-skeleton-bar bar-3" />
          </div>
        </div>
      ) : (
        /* Rendered Sections */
        <div className="summary-sections-wrap">
          {sections.map((section, sIdx) => (
            <SummarySectionRenderer
              key={`${section.title}-${sIdx}`}
              section={section}
              index={sIdx}
              onTimestamp={onTimestamp}
            />
          ))}

          {/* Streaming Indicator */}
          {isStreaming && (
            <div className="summary-streaming-indicator">
              <span className="summary-pulse-dot" />
              <span>Writing summary…</span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
