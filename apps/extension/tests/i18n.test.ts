import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCALES, formatNumber, t } from '../shared/i18n';
import ar from '../shared/i18n/dictionaries/ar';
import de from '../shared/i18n/dictionaries/de';
import es from '../shared/i18n/dictionaries/es';
import fr from '../shared/i18n/dictionaries/fr';
import hi from '../shared/i18n/dictionaries/hi';
import ja from '../shared/i18n/dictionaries/ja';
import ko from '../shared/i18n/dictionaries/ko';
import pt from '../shared/i18n/dictionaries/pt';
import zh from '../shared/i18n/dictionaries/zh';

const DICTIONARIES: Record<string, Record<string, string>> = { ar, de, es, fr, hi, ja, ko, pt, zh };

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.output', '.wxt', 'tests', 'dictionaries'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('i18n & dictionaries', () => {
  it('configures all 10 locales with Arabic as RTL', () => {
    expect(LOCALES.map((l) => l.code)).toEqual(['en', 'ar', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh']);
    expect(LOCALES.find((l) => l.code === 'ar')?.dir).toBe('rtl');
    expect(LOCALES.filter((l) => l.code !== 'ar').every((l) => l.dir === 'ltr')).toBe(true);
  });

  it('interpolates values and formats numbers in English', () => {
    expect(t('Delete “{title}”? This can’t be undone.', { title: 'Notes' })).toBe('Delete “Notes”? This can’t be undone.');
    expect(formatNumber(1250)).toBe('1,250');
  });

  it('contains non-empty translations for every t() literal in all 9 non-English dictionaries', () => {
    const extRoot = path.resolve(__dirname, '..');
    const files = collectSourceFiles(extRoot);
    const keys = new Set<string>();
    const pattern = /\bt\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g;

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(src))) {
        keys.add(match[2]!.replace(/\\n/g, '\n').replace(/\\([\\'"])/g, '$1'));
      }
    }

    expect(keys.size).toBeGreaterThan(100);
    for (const [lang, dict] of Object.entries(DICTIONARIES)) {
      const missing = [...keys].filter((k) => !dict[k] || !dict[k]!.trim());
      expect(missing, `Missing translations in ${lang}`).toEqual([]);
    }
  });
});
