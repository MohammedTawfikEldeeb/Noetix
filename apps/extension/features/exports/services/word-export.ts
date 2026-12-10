import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from 'docx';
import type { BlockContent, DefinitionContent, List, PhrasingContent, RootContent, TableRow as MdTableRow } from 'mdast';
import type { ExportDocument } from './export-plan';
import { isRightToLeft, parseExportMarkdown, plainText, RTL_CHAR, safeLink } from './markdown-ast';

/**
 * Word (.docx) rendering of a planned PDF/Word export document. The Markdown is
 * parsed with the same remark + GFM grammar the panel and the PDF view use, then
 * walked into Word paragraphs. Loaded only when someone exports to Word.
 *
 * Right-to-left text (Arabic) is marked as such, paragraph by paragraph, so Word
 * lays it out and shapes it itself; every other script is left to Word's fonts.
 */

const INK = '1C1C19';
const MUTED = '73736D';
const ACCENT = '2563EB';
const RULE = 'E5E2DD';
const QUOTE_FILL = 'F7F5F0';
const ORDERED = 'noetix-ordered';

type Inline = { bold?: boolean; italics?: boolean; code?: boolean; link?: string };

function runs(nodes: readonly PhrasingContent[], style: Inline = {}): ParagraphChild[] {
  return nodes.flatMap((node): ParagraphChild[] => {
    switch (node.type) {
      case 'text': return [textRun(node.value, style)];
      case 'inlineCode': return [textRun(node.value, { ...style, code: true })];
      case 'strong': return runs(node.children, { ...style, bold: true });
      case 'emphasis': return runs(node.children, { ...style, italics: true });
      case 'delete': return runs(node.children, style);
      case 'break': return [new TextRun({ break: 1 })];
      case 'link': {
        const url = safeLink(node.url);
        if (!url || style.link) return runs(node.children, style);
        return [new ExternalHyperlink({ link: url, children: runs(node.children, { ...style, link: url }) as TextRun[] })];
      }
      default: return 'value' in node && typeof node.value === 'string' ? [textRun(node.value, style)] : [];
    }
  });
}

function textRun(text: string, style: Inline): TextRun {
  return new TextRun({
    text,
    bold: style.bold,
    italics: style.italics,
    rightToLeft: RTL_CHAR.test(text) || undefined,
    ...(style.code ? { font: 'Consolas', shading: { type: ShadingType.CLEAR, fill: 'F0EDE8', color: 'auto' } } : {}),
    ...(style.link ? { color: ACCENT, underline: {} } : {}),
  });
}

type Context = { quote: boolean; listLevel: number; firstSection: boolean; orderedLists: number };

const QUOTE_FORMAT = {
  indent: { left: 360 },
  border: { left: { style: BorderStyle.SINGLE, size: 18, color: ACCENT, space: 8 } },
  shading: { type: ShadingType.CLEAR, fill: QUOTE_FILL, color: 'auto' },
} as const;

const HEADING = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];

function paragraph(children: ParagraphChild[], text: string, context: Context, extra: Record<string, unknown> = {}): Paragraph {
  return new Paragraph({
    children,
    bidirectional: isRightToLeft(text) || undefined,
    ...(context.quote ? QUOTE_FORMAT : {}),
    ...extra,
  });
}

function blocks(nodes: readonly (RootContent | BlockContent | DefinitionContent)[], context: Context): Array<Paragraph | Table> {
  return nodes.flatMap((node): Array<Paragraph | Table> => {
    switch (node.type) {
      case 'heading': {
        const text = plainText(node.children);
        // Each section (`#`) after the first starts on a new page.
        const breakBefore = node.depth === 1 && !context.firstSection;
        if (node.depth === 1) context.firstSection = false;
        return [paragraph(runs(node.children), text, context, { heading: HEADING[Math.min(node.depth, 4) - 1], pageBreakBefore: breakBefore || undefined, keepNext: true })];
      }
      case 'paragraph':
        return [paragraph(runs(node.children), plainText(node.children), context)];
      case 'blockquote':
        return blocks(node.children, { ...context, quote: true });
      case 'list':
        return list(node, context);
      case 'thematicBreak':
        return [new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: RULE, space: 1 } }, spacing: { after: 200 } })];
      case 'code':
        return node.value.split('\n').map((line) => new Paragraph({
          children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 19 })],
          shading: { type: ShadingType.CLEAR, fill: 'F3F0EA', color: 'auto' },
          spacing: { after: 0 },
        }));
      case 'table':
        return [table(node.children), new Paragraph({ children: [] })];
      case 'html':
        return node.value.trim() ? [paragraph([textRun(node.value, {})], node.value, context)] : [];
      default:
        return [];
    }
  });
}

function list(node: List, context: Context): Array<Paragraph | Table> {
  const level = Math.min(context.listLevel, 8);
  const instance = node.ordered ? ++context.orderedLists : 0;
  return node.children.flatMap((item) => item.children.flatMap((child, index): Array<Paragraph | Table> => {
    if (child.type === 'list') return list(child, { ...context, listLevel: context.listLevel + 1 });
    if (index === 0 && child.type === 'paragraph') {
      const marker = node.ordered ? { numbering: { reference: ORDERED, level, instance } } : { bullet: { level } };
      return [paragraph(runs(child.children), plainText(child.children), context, marker)];
    }
    return blocks([child], context);
  }));
}

function table(rows: readonly MdTableRow[]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map((row, rowIndex) => new TableRow({
      tableHeader: rowIndex === 0,
      children: row.children.map((cell) => new TableCell({
        shading: rowIndex === 0 ? { type: ShadingType.CLEAR, fill: 'F0EDE8', color: 'auto' } : undefined,
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        children: [new Paragraph({
          children: runs(cell.children, { bold: rowIndex === 0 }),
          bidirectional: isRightToLeft(plainText(cell.children)) || undefined,
        })],
      })),
    })),
  });
}

function coverBlock(document: ExportDocument): Paragraph[] {
  const cover = document.cover;
  if (!cover) return [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(document.title)] })];
  const date = new Date(cover.exportedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const source: ParagraphChild = cover.source.url
    ? new ExternalHyperlink({ link: cover.source.url, children: [new TextRun({ text: cover.source.label, color: ACCENT, underline: {} })] })
    : new TextRun({ text: cover.source.label, color: MUTED });
  return [
    new Paragraph({ children: [new TextRun({ text: `NOETIX · ${cover.section.toUpperCase()}`, color: ACCENT, bold: true, size: 17, characterSpacing: 30 })], spacing: { after: 80 } }),
    new Paragraph({ heading: HeadingLevel.TITLE, bidirectional: isRightToLeft(cover.title) || undefined, children: [new TextRun({ text: cover.title, rightToLeft: RTL_CHAR.test(cover.title) || undefined })] }),
    new Paragraph({
      children: [source, new TextRun({ text: `   ·   Exported ${date}`, color: MUTED })],
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: RULE, space: 10 } },
      spacing: { after: 360 },
    }),
  ];
}

/** The Word document for one planned export document. */
export function buildWordDocument(document: ExportDocument): Document {
  const tree = parseExportMarkdown(document.content);
  const context: Context = { quote: false, listLevel: 0, firstSection: true, orderedLists: 0 };
  return new Document({
    creator: 'Noetix',
    title: document.title,
    description: 'Exported from Noetix',
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22, color: INK }, paragraph: { spacing: { after: 140, line: 300 } } },
        title: { run: { font: 'Calibri', size: 48, bold: true, color: INK }, paragraph: { spacing: { after: 120 } } },
        heading1: { run: { font: 'Calibri', size: 34, bold: true, color: INK }, paragraph: { spacing: { before: 120, after: 200 } } },
        heading2: { run: { font: 'Calibri', size: 27, bold: true, color: INK }, paragraph: { spacing: { before: 280, after: 120 } } },
        heading3: { run: { font: 'Calibri', size: 24, bold: true, color: INK }, paragraph: { spacing: { before: 220, after: 100 } } },
        heading4: { run: { font: 'Calibri', size: 22, bold: true, color: MUTED }, paragraph: { spacing: { before: 200, after: 80 } } },
      },
    },
    numbering: {
      config: [{
        reference: ORDERED,
        levels: Array.from({ length: 9 }, (_, level) => ({
          level,
          format: LevelFormat.DECIMAL,
          text: `%${level + 1}.`,
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
        })),
      }],
    },
    sections: [{
      properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: 'Noetix  ·  ', color: MUTED, size: 16 }), new TextRun({ children: [PageNumber.CURRENT], color: MUTED, size: 16 })],
          })],
        }),
      },
      children: [...coverBlock(document), ...blocks(tree.children, context)],
    }],
  });
}

export async function wordDocumentBlob(document: ExportDocument): Promise<Blob> {
  const blob = await Packer.toBlob(buildWordDocument(document));
  return blob.type ? blob : new Blob([blob], { type: document.mimeType });
}
