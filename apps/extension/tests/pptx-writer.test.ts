import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { writePptx } from '../../../packages/slides/src/pptx-writer';

describe('writePptx', () => {
  it('writes a zip with the parts PowerPoint needs, one slide per page', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const bytes = writePptx({
      title: 'A & B', layoutWidth: 1280,
      pages: [
        { jpeg, pixelWidth: 10, pixelHeight: 10, links: [{ x: 10, y: 10, width: 50, height: 20, url: 'https://youtu.be/x?a=1&t=3s' }] },
        { jpeg, pixelWidth: 10, pixelHeight: 10, links: [] },
      ],
    });
    expect(String.fromCharCode(...bytes.slice(0, 2))).toBe('PK');
    const text = new TextDecoder('latin1').decode(bytes);
    for (const part of ['[Content_Types].xml', 'ppt/presentation.xml', 'ppt/slides/slide2.xml', 'ppt/media/image1.jpg', 'ppt/theme/theme1.xml']) expect(text).toContain(part);
    expect(text).toContain('a=1&amp;t=3s');
    if (process.env.PPTX_OUT) writeFileSync(process.env.PPTX_OUT, bytes);
  });
});
