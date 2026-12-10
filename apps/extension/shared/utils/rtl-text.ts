/**
 * Some PDF tools write Arabic as presentation-form glyphs (U+FB50–U+FDFF, U+FE70–U+FEFF) in visual
 * order, so pdf.js reads each line backwards ("ﺎﺒﺘﺧا ﺮﻳﺮﻘﺗ" for "تقرير اختبار"). A line that has such
 * glyphs is turned back into normal letters (NFKC) and reading order; runs of Latin letters and
 * digits inside it keep their own left-to-right order. Lines without those glyphs are left alone.
 */
const PRESENTATION_FORMS = /[ﭐ-﷿ﹰ-﻿]/;
const LTR_RUN = /[A-Za-z0-9][A-Za-z0-9.,:%/\-+]*/g;

function fixLine(line: string): string {
  if (!PRESENTATION_FORMS.test(line)) return line;
  const reversed = Array.from(line.normalize('NFKC')).reverse().join('');
  return reversed.replace(LTR_RUN, (run) => Array.from(run).reverse().join(''));
}

export function fixVisualArabic(text: string): string {
  return PRESENTATION_FORMS.test(text) ? text.split('\n').map(fixLine).join('\n') : text;
}
