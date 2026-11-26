import type { ReactNode } from 'react';
import React from 'react';
import { containsArabic, timestampSeconds } from '../../../shared/utils/text';
import { PageCitation } from '../../../shared/components/PageCitation';
import { citationPage } from '../../pdf/utils/pdf-text';

export { containsArabic, timestampSeconds };

/** The headings the backend prompts spell out, for summaries that kept them in English. */
const ARABIC_HEADINGS: Record<string, string> = {
  'overview': 'نظرة عامة',
  'summary': 'الملخص',
  'core breakdown': 'التفاصيل الأساسية',
  'deep dive': 'شرح بالتفصيل',
  'key points': 'أهم النقاط',
  'key takeaways': 'أهم الخلاصات',
  'takeaways': 'الخلاصات',
  'evidence': 'الأدلة',
  'evidence and examples': 'أدلة وأمثلة',
  'notable details & examples': 'تفاصيل وأمثلة مهمة',
  'nuance and conclusion': 'ملاحظات وخلاصة',
  'caveats & synthesis': 'تحفظات وخلاصة',
  'conclusion': 'الخلاصة',
  'chapters': 'الفصول',
};

/** A known English heading in an Arabic summary is shown in Arabic; any other stays as written. */
export function localizeHeading(title: string, arabicContent: boolean): string {
  const known = ARABIC_HEADINGS[title.trim().replace(/:$/, '').toLowerCase()];
  return arabicContent && known ? known : title;
}

export function isPureDivider(line: string): boolean {
  return /^\s*[-*_]{3,}\s*$/.test(line);
}

export function parseHeadingWithLevel(line: string): { title: string; level: number } | null {
  const trimmed = line.trim();
  if (!trimmed || isPureDivider(trimmed)) return null;

  // Markdown style: # Heading, ## Heading, ### Heading, #### Heading
  const mdMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
  if (mdMatch) {
    return {
      title: mdMatch[2]!.replace(/^\*{2}|\*{2}$/g, '').trim(),
      level: mdMatch[1]!.length,
    };
  }

  // Bold style line: **Overview** or **Key Takeaways:** or **Key Takeaways**
  const boldMatch = trimmed.match(/^\*{2}([^*]+?)\*{2}:?$/);
  if (boldMatch) {
    return { title: boldMatch[1]!.trim(), level: 2 };
  }

  // Common section headings without formatting:
  const commonMatch = trimmed.match(
    /^(overview|deep dive|core breakdown|key takeaways|takeaways|key points|notable details & examples|evidence and examples|evidence|caveats & synthesis|nuance and conclusion|conclusion|chapters|summary):?$/i,
  );
  if (commonMatch) {
    return { title: commonMatch[1]!.trim(), level: 2 };
  }

  return null;
}

export function parseHeading(line: string): string | null {
  return parseHeadingWithLevel(line)?.title ?? null;
}

function cleanQuotes(str: string): string {
  const trimmed = str.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('“') && trimmed.endsWith('”')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function extractDocumentTitle(text: string): { title?: string; body: string } {
  const trimmed = text.trim();
  if (!trimmed) return { body: '' };

  // Match leading # Summary of "..." or # Title
  const h1Match = trimmed.match(/^#\s+(.+?)(?:\r?\n|$)/);
  if (h1Match) {
    const rawTitle = cleanQuotes(h1Match[1]!);
    const rest = trimmed.slice(h1Match[0].length).replace(/^(\s*[-*_]{3,}\s*)+/, '').trim();
    if (rest.length > 0) {
      return { title: rawTitle, body: rest };
    }
  }

  // Match ## Summary of "..." or **Summary of "..."** at the very beginning
  const summaryOfMatch = trimmed.match(
    /^(?:##?\s+|\*{2})Summary of\s+["'“]?([^"'\n\r”]+)["'”]?\*{0,2}:?(?:\r?\n|$)/i,
  );
  if (summaryOfMatch) {
    const rawTitle = `Summary of “${summaryOfMatch[1]!.trim()}”`;
    const rest = trimmed.slice(summaryOfMatch[0].length).replace(/^(\s*[-*_]{3,}\s*)+/, '').trim();
    if (rest.length > 0) {
      return { title: rawTitle, body: rest };
    }
  }

  return { body: text };
}

export function renderInlineMarkdown(
  text: string,
  keyPrefix = 'md',
  onTimestamp?: (seconds: number) => void,
): ReactNode[] {
  const pattern =
    /(\*\*[^*]+?\*\*|__[^_]+?__|`[^`]+?`|\*[^*\n]+?\*|【\d{1,3}:\d{2}(?::\d{2})?】|\[\d{1,3}:\d{2}(?::\d{2})?\]|\b(?:\d{1,2}:)?\d{2}:\d{2}\b|\((?:pp?|ص)\.?\s?\d{1,4}(?:\s?[–-]\s?\d{1,4})?(?:\s?[,،]\s?\d{1,4})*\))/g;
  const parts = text.split(pattern).filter(Boolean);

  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
      const inner = part.slice(2, -2);
      return (
        <strong key={key} className="summary-strong">
          {renderInlineMarkdown(inner, `${key}-inner`, onTimestamp)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={key} className="summary-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return (
        <em key={key} className="summary-em">
          {part.slice(1, -1)}
        </em>
      );
    }
    const citedPage = citationPage(part);
    if (citedPage !== null) return <PageCitation key={key} label={part} page={citedPage} />;
    const timeMatch = part.match(/^[【\[]?((?:\d{1,3}:)?\d{1,3}:\d{2})[】\]]?$/);
    if (timeMatch) {
      const seconds = timestampSeconds(timeMatch[1]!);
      if (seconds !== null) {
        if (onTimestamp) {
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
        return (
          <span key={key} className="summary-timestamp-badge static" title={`Timestamp: ${timeMatch[1]}`}>
            {timeMatch[1]}
          </span>
        );
      }
    }
    return part;
  });
}

export function cellsFromRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, '|').trim());
}

export function isTableDivider(line: string): boolean {
  const cells = cellsFromRow(line);
  return line.includes('|') && cells.length > 1 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

export type SectionData = {
  title: string;
  level?: number;
  lines: string[];
};

export function parseSummarySections(text: string): SectionData[] {
  const rawLines = text.split('\n');
  const sections: SectionData[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i] ?? '';
    const heading = parseHeadingWithLevel(line);

    if (heading) {
      sections.push({ title: heading.title, level: heading.level, lines: [] });
    } else {
      if (!sections.length) {
        sections.push({ title: 'Overview', level: 2, lines: [] });
      }
      const current = sections[sections.length - 1];
      if (current) {
        current.lines.push(line);
      }
    }
  }

  // Clean lines: strip leading and trailing dividers from sections
  return sections
    .map((sec) => {
      let start = 0;
      let end = sec.lines.length;
      while (start < end && (!sec.lines[start]?.trim() || isPureDivider(sec.lines[start]!))) {
        start++;
      }
      while (end > start && (!sec.lines[end - 1]?.trim() || isPureDivider(sec.lines[end - 1]!))) {
        end--;
      }
      return {
        title: sec.title,
        level: sec.level ?? 2,
        lines: sec.lines.slice(start, end),
      };
    })
    .filter((sec) => sec.lines.length > 0 || sec.title !== 'Overview');
}
