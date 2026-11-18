import { useState, type ReactNode } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ListChecks,
  ListVideo,
  Quote,
  Sparkles,
  Trash2,
  WandSparkles,
} from 'lucide-react';

export function containsArabic(text: string): boolean {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/.test(text);
}

function timestampSeconds(value: string): number | null {
  const parts = value.split(':').map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0) || parts[parts.length - 1]! >= 60) return null;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3 && parts[1]! < 60) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return null;
}

function parseHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Markdown style: ## Heading or ### Heading
  const mdMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
  if (mdMatch) {
    return mdMatch[1]!.replace(/^\*{2}|\*{2}$/g, '').trim();
  }

  // Bold style line: **Overview** or **Key Takeaways:** or **Key Takeaways**
  const boldMatch = trimmed.match(/^\*{2}([^*]+?)\*{2}:?$/);
  if (boldMatch) {
    return boldMatch[1]!.trim();
  }

  // Common section headings without formatting:
  const commonMatch = trimmed.match(/^(overview|key takeaways|takeaways|evidence and examples|evidence|nuance and conclusion|conclusion|chapters|summary):?$/i);
  if (commonMatch) {
    return commonMatch[1]!.trim();
  }

  return null;
}

export function renderInlineMarkdown(text: string, keyPrefix: string, onTimestamp?: (seconds: number) => void): ReactNode[] {
  const pattern = /(\*\*[^*]+?\*\*|__[^_]+?__|`[^`]+?`|\*[^*\n]+?\*|【\d{1,3}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\])/g;
  const parts = text.split(pattern).filter(Boolean);

  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
      const inner = part.slice(2, -2);
      return <strong key={key} className="summary-strong">{renderInlineMarkdown(inner, `${key}-inner`, onTimestamp)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={key} className="summary-inline-code">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={key} className="summary-em">{part.slice(1, -1)}</em>;
    }
    const timeMatch = part.match(/^[【\[]((?:\d{1,3}:)?\d{1,3}:\d{2})[】\]]$/);
    if (timeMatch && onTimestamp) {
      const seconds = timestampSeconds(timeMatch[1]!);
      if (seconds !== null) {
        return (
          <button
            key={key}
            type="button"
            className="summary-timestamp-badge"
            title={`Jump to ${timeMatch[1]}`}
            onClick={() => onTimestamp(seconds)}
          >
            {timeMatch[1]}
          </button>
        );
      }
    }
    return part;
  });
}

function cellsFromRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableDivider(line: string) {
  const cells = cellsFromRow(line);
  return line.includes('|') && cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

type SectionData = {
  title: string;
  lines: string[];
};

export function parseSummarySections(text: string): SectionData[] {
  const rawLines = text.split('\n');
  const sections: SectionData[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i] ?? '';
    const heading = parseHeading(line);

    if (heading) {
      sections.push({ title: heading, lines: [] });
    } else {
      if (!sections.length) {
        sections.push({ title: 'Overview', lines: [] });
      }
      const current = sections[sections.length - 1];
      if (current) {
        current.lines.push(line);
      }
    }
  }

  // Filter out completely empty sections if there are multiple sections
  return sections.filter((sec) => sec.lines.some((l) => l.trim().length > 0) || sec.title.length > 0);
}

function getSectionIcon(title: string) {
  const lower = title.toLowerCase();
  if (lower.includes('overview') || lower.includes('summary')) return BookOpen;
  if (lower.includes('takeaway') || lower.includes('point') || lower.includes('action')) return ListChecks;
  if (lower.includes('evidence') || lower.includes('example')) return Sparkles;
  if (lower.includes('nuance') || lower.includes('conclusion')) return CheckCircle2;
  if (lower.includes('chapter')) return ListVideo;
  return Sparkles;
}

export function SummarySectionRenderer({
  section,
  index,
  onTimestamp,
}: {
  section: SectionData;
  index: number;
  onTimestamp?: (seconds: number) => void;
}) {
  const Icon = getSectionIcon(section.title);
  const isTakeaways = /takeaway|point/i.test(section.title);
  const lines = section.lines;

  // Count bullets if takeaways
  const bulletCount = lines.filter((l) => /^\s*[-*•]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)).length;

  function renderLines() {
    const nodes: ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i] ?? '';
      const nextLine = lines[i + 1];

      // Table handling
      if (line.includes('|') && nextLine && isTableDivider(nextLine)) {
        const headers = cellsFromRow(line);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i]?.includes('|')) {
          rows.push(cellsFromRow(lines[i] ?? ''));
          i += 1;
        }
        nodes.push(
          <div className="summary-table-container" key={`table-${i}`}>
            <table className="summary-data-table">
              <thead>
                <tr>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx}>{renderInlineMarkdown(h, `th-${hIdx}`, onTimestamp)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {headers.map((_, cIdx) => (
                      <td key={cIdx}>{renderInlineMarkdown(row[cIdx] ?? '', `td-${rIdx}-${cIdx}`, onTimestamp)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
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
      const bulletMatch = line.match(/^\s*[-*•]\s+(.+)/);
      const numberMatch = line.match(/^\s*(\d+)[.)]\s+(.+)/);

      if (bulletMatch || numberMatch) {
        const rawContent = bulletMatch?.[1] ?? numberMatch?.[2] ?? '';
        const numberLabel = numberMatch?.[1];

        nodes.push(
          <div className={`summary-takeaway-item ${isTakeaways ? 'is-highlight' : ''}`} key={`item-${i}`}>
            <span className="summary-takeaway-indicator">
              {numberLabel ? <span className="takeaway-num">{numberLabel}</span> : <span className="takeaway-dot" />}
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
    <div className={`summary-section-card ${isTakeaways ? 'section-takeaways' : ''}`}>
      <div className="summary-section-header">
        <div className="summary-section-title-wrap">
          <span className="summary-section-icon">
            <Icon size={14} />
          </span>
          <h3 className="summary-section-title">{section.title}</h3>
        </div>
        {isTakeaways && bulletCount > 0 && (
          <span className="summary-section-pill">{bulletCount} {bulletCount === 1 ? 'point' : 'points'}</span>
        )}
      </div>
      <div className="summary-section-body">
        {renderLines()}
      </div>
    </div>
  );
}

export function SummaryResponseCard({
  type = 'selection',
  selectedText,
  text,
  isStreaming = false,
  onDelete,
  onTimestamp,
  className = '',
}: {
  type?: 'selection' | 'page' | 'video';
  selectedText?: string;
  text: string;
  isStreaming?: boolean;
  onDelete?: () => void;
  onTimestamp?: (seconds: number) => void;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [isQuoteExpanded, setIsQuoteExpanded] = useState(false);

  const isArabic = containsArabic(text || selectedText || '');
  const sections = parseSummarySections(text);
  const showShimmer = isStreaming && (!text || text.length < 15);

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
        <div className="summary-card-badge">
          <WandSparkles size={12} className="summary-badge-icon" />
          <span>{badgeLabel}</span>
          {isStreaming && <span className="summary-live-dot" title="Generating…" />}
        </div>
        <div className="summary-card-actions">
          <button
            type="button"
            className={`summary-action-btn ${copied ? 'is-copied' : ''}`}
            title="Copy summary"
            onClick={handleCopy}
            disabled={!text}
          >
            {copied ? (
              <>
                <Check size={12} />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy size={12} />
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
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Selected Passage (if present) */}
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
            <span>Analyzing passage & generating key insights…</span>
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

          {/* Streaming Indicator when text is partially rendered */}
          {isStreaming && (
            <div className="summary-streaming-indicator">
              <span className="summary-pulse-dot" />
              <span>Streaming insights…</span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
