/* A saved summary, laid out the way the extension's side panel lays it out
   (apps/extension/features/summaries). Keep the two reading the same. */
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import { containsArabic, isTableSeparator, renderInline, splitTableRow } from './markdown';

interface Section {
  title: string;
  level: number;
  lines: string[];
}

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

const BARE_HEADING = new RegExp(`^(${Object.keys(ARABIC_HEADINGS).join('|')}):?$`, 'i');
const DIVIDER = /^\s*[-*_]{3,}\s*$/;
const BULLET = /^(\s*)(?:[-*•+]|\d+[.)])\s+(.*)$/;

function parseHeading(line: string): { title: string; level: number } | null {
  const trimmed = line.trim();
  if (!trimmed || DIVIDER.test(trimmed)) return null;
  const hashed = trimmed.match(/^(#{1,4})\s+(.+)$/);
  if (hashed) return { title: hashed[2]!.replace(/^\*{2}|\*{2}$/g, '').trim(), level: hashed[1]!.length };
  const bolded = trimmed.match(/^\*{2}([^*]+?)\*{2}:?$/);
  if (bolded) return { title: bolded[1]!.trim(), level: 2 };
  const bare = trimmed.match(BARE_HEADING);
  return bare ? { title: bare[1]!, level: 2 } : null;
}

function parseSummary(text: string): { title: string; sections: Section[] } {
  let body = text.replace(/\r\n/g, '\n').trim();
  let title = '';
  const lead = body.match(/^#\s+(.+)\n/);
  if (lead) {
    title = lead[1]!.trim().replace(/^["“']|["”']$/g, '');
    body = body.slice(lead[0].length);
  }

  const sections: Section[] = [];
  let inCode = false;
  for (const line of body.split('\n')) {
    if (line.trim().startsWith('```')) inCode = !inCode;
    const heading = inCode ? null : parseHeading(line);
    if (heading) {
      sections.push({ ...heading, lines: [] });
      continue;
    }
    if (!sections.length) {
      if (!line.trim()) continue;
      sections.push({ title: 'Overview', level: 2, lines: [] });
    }
    sections[sections.length - 1]!.lines.push(line);
  }
  return { title, sections };
}

function renderLines(
  lines: string[],
  videoId: string | null | undefined,
  onPageJump?: (page: number) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let index = 0;
  let inSubGroup = false;

  while (index < lines.length) {
    const line = lines[index]!;
    const trimmed = line.trim();

    if (!trimmed || DIVIDER.test(line)) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.trim().startsWith('```')) code.push(lines[index++]!);
      index += 1;
      nodes.push(<pre key={index} className="lib-code-block"><code>{code.join('\n')}</code></pre>);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index]!)) {
        quote.push(lines[index++]!.replace(/^\s*>\s?/, ''));
      }
      nodes.push(<blockquote key={index} dir="auto">{renderInline(quote.join(' '), videoId, onPageJump)}</blockquote>);
      inSubGroup = false;
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1]!)) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index]!.includes('|')) rows.push(splitTableRow(lines[index++]!));
      nodes.push(
        <div key={index} className="lib-table-wrap">
          <table className="lib-table">
            <thead>
              <tr>{headers.map((cell, c) => <th key={c} dir="auto">{renderInline(cell, videoId, onPageJump)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>{headers.map((_, c) => <td key={c} dir="auto">{renderInline(row[c] ?? '', videoId, onPageJump)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      inSubGroup = false;
      continue;
    }

    // Each point is its own slip; sub-points hang under it, lighter.
    const bullet = line.match(BULLET);
    if (bullet) {
      const content = bullet[2]!;
      const isCategory = content.trim().endsWith(':');
      const hasBoldLead = /^\*\*[^*]+?\*\*/.test(content.trim());
      const nested = bullet[1]!.length >= 2 || (inSubGroup && !hasBoldLead && !isCategory);
      if (isCategory) inSubGroup = true;
      else if (hasBoldLead) inSubGroup = false;
      nodes.push(
        <div key={index} className={`lib-slip${nested ? ' nested' : ''}`}>
          <i aria-hidden="true" />
          <p dir="auto">{renderInline(content, videoId, onPageJump)}</p>
        </div>,
      );
      index += 1;
      continue;
    }

    nodes.push(<p key={index} className="lib-brief-paragraph" dir="auto">{renderInline(trimmed, videoId, onPageJump)}</p>);
    inSubGroup = false;
    index += 1;
  }

  return nodes;
}

const SECTION_HAS_STRUCTURE = /^\s*(?:[-*•+]|\d+[.)])\s+|^\s*\|/;

function BriefSection({
  section,
  children,
  tone,
  lead,
  closing,
  arabic,
  videoId,
  onPageJump,
}: {
  section: Section;
  children: Section[];
  tone: number;
  lead: boolean;
  closing: boolean;
  arabic: boolean;
  videoId?: string | null;
  onPageJump?: (page: number) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const heading = (title: string) =>
    (arabic && ARABIC_HEADINGS[title.trim().replace(/:$/, '').toLowerCase()]) || title;

  return (
    <section className={`lib-brief-section tone-${tone}${lead ? ' lead' : ''}${closing ? ' closing' : ''}`}>
      <h3>
        <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>
          <span dir="auto">{heading(section.title)}</span>
          {collapsed ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronUp size={15} aria-hidden="true" />}
        </button>
      </h3>
      {!collapsed && (
        <>
          {renderLines(section.lines, videoId, onPageJump)}
          {children.map((child, index) => (
            <div key={`${child.title}-${index}`} className="lib-brief-sub">
              <h4 dir="auto">{heading(child.title)}</h4>
              {renderLines(child.lines, videoId, onPageJump)}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export function SummaryBrief({
  kind,
  label,
  text,
  passage,
  youtubeVideoId,
  onPageJump,
}: {
  kind: 'source' | 'passage';
  label: string;
  text: string;
  /** The text that was summarised, for a passage summary. */
  passage?: string;
  youtubeVideoId?: string | null;
  onPageJump?: (page: number) => void;
}) {
  const [copied, setCopied] = useState(false);
  const { title, sections } = parseSummary(text);
  const arabic = containsArabic(text);
  const words = text.trim().split(/\s+/).filter(Boolean).length;

  // Headings deeper than the shallowest one belong to the section above them.
  const topLevel = Math.max(2, Math.min(...sections.map((section) => section.level)));
  const tree: { section: Section; children: Section[] }[] = [];
  for (const section of sections) {
    if (section.level > topLevel && tree.length) tree[tree.length - 1]!.children.push(section);
    else tree.push({ section, children: [] });
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(passage ? `Selected passage:\n"${passage}"\n\nSummary:\n${text}` : text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* The clipboard can be refused; the text stays selectable. */
    }
  };

  return (
    <article className={`lib-brief ${kind}`} dir={arabic ? 'rtl' : 'ltr'}>
      <header className="lib-brief-bar">
        <span className="lib-kicker" dir="ltr">{label}</span>
        {words > 30 && <span className="lib-read-time" dir="ltr">{Math.max(1, Math.ceil(words / 200))} min · {words} words</span>}
        <button type="button" className="lib-copy-btn" onClick={() => void copy()}>
          {copied ? <><Check size={13} />Copied</> : <><Copy size={13} />Copy</>}
        </button>
      </header>

      {title && <h2 className="lib-brief-title" dir="auto">{title}</h2>}
      {passage && <blockquote className="lib-brief-source" dir="auto">“{passage}”</blockquote>}

      {tree.map((node, index) => (
        <BriefSection
          key={`${node.section.title}-${index}`}
          section={node.section}
          children={node.children}
          tone={index % 4}
          lead={index === 0}
          closing={
            index > 0 && index === tree.length - 1 && node.children.length === 0
            && !node.section.lines.some((line) => SECTION_HAS_STRUCTURE.test(line))
          }
          arabic={arabic}
          videoId={youtubeVideoId}
          onPageJump={onPageJump}
        />
      ))}
    </article>
  );
}
