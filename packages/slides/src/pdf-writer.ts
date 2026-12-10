/**
 * Writes a PDF whose pages are each one JPEG image covering the page, with link areas over the
 * links. Kept to the few PDF objects this needs; see ISO 32000-1. Slides use a 16:9 page.
 */

export type PdfLink = { x: number; y: number; width: number; height: number; url: string };

export type PdfPage = {
  jpeg: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  /** Link areas in layout pixels, where the page is `layoutWidth` wide. */
  links: PdfLink[];
};

/** A 16:9 page, 13.33 × 7.5 inches: PowerPoint's widescreen size. */
export const SLIDE_POINTS = { width: 960, height: 540 } as const;

const encoder = new TextEncoder();

function textString(text: string): string {
  let hex = 'FEFF';
  for (let index = 0; index < text.length; index += 1) hex += text.charCodeAt(index).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

function decodeSafely(url: string): string {
  try { return decodeURI(url); } catch { return url; }
}

function asciiString(text: string): string {
  const ascii = encodeURI(decodeSafely(text)).replace(/[^\x20-\x7e]/g, '');
  return `(${ascii.replace(/[\\()]/g, (char) => `\\${char}`)})`;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function writePdf(input: {
  title: string;
  layoutWidth: number;
  pageSize?: { width: number; height: number };
  pages: readonly PdfPage[];
}): Uint8Array<ArrayBuffer> {
  const size = input.pageSize ?? SLIDE_POINTS;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: string | Array<string | Uint8Array>) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    for (const part of typeof body === 'string' ? [body] : body) push(part);
    push('\nendobj\n');
  };

  let nextId = 4;
  const plan = input.pages.map((page) => ({ page, id: nextId++, content: nextId++, image: nextId++, links: page.links.map(() => nextId++) }));
  const scale = size.width / input.layoutWidth;

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${plan.length} /Kids [${plan.map((entry) => `${entry.id} 0 R`).join(' ')}] >>`);
  object(3, `<< /Title ${textString(input.title)} /Producer (Noetix) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);

  for (const entry of plan) {
    const annots = entry.links.length ? ` /Annots [${entry.links.map((id) => `${id} 0 R`).join(' ')}]` : '';
    object(entry.id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.width} ${size.height}] /Resources << /XObject << /Im0 ${entry.image} 0 R >> >> /Contents ${entry.content} 0 R${annots} >>`);
    const stream = `q\n${size.width} 0 0 ${size.height} 0 0 cm\n/Im0 Do\nQ\n`;
    object(entry.content, `<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}endstream`);
    object(entry.image, [
      `<< /Type /XObject /Subtype /Image /Width ${entry.page.pixelWidth} /Height ${entry.page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${entry.page.jpeg.length} >>\nstream\n`,
      entry.page.jpeg,
      '\nendstream',
    ]);
    entry.page.links.forEach((link, index) => {
      const x1 = round(link.x * scale);
      const x2 = round((link.x + link.width) * scale);
      const y1 = round(size.height - (link.y + link.height) * scale);
      const y2 = round(size.height - link.y * scale);
      object(entry.links[index]!, `<< /Type /Annot /Subtype /Link /Rect [${x1} ${y1} ${x2} ${y2}] /Border [0 0 0] /A << /S /URI /URI ${asciiString(link.url)} >> >>`);
    });
  }

  const xref = length;
  push(`xref\n0 ${nextId}\n0000000000 65535 f \n`);
  for (let id = 1; id < nextId; id += 1) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${nextId} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
