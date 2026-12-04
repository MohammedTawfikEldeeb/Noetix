import { afterEach, describe, expect, it } from 'vitest';
import catalog from '../../../backend/app/services/billing/catalog.json?raw';
import presentation from '../../../backend/app/services/billing/presentation.py?raw';
import { renderPage } from '../entry-server';
import { FEATURES } from '../landing/features';
import { ART_POINTS, EXPORT_CHECKS, FAQ, MARQUEE, SCENE_POINTS, PLANS, SCENES, STYLES } from '../landing/HomePage';
import { QUESTIONS, SEGMENTS, SENTENCE } from '../landing/mockups';
import { PAGES } from '../landing/PdfDemo';
import { PUBLIC_PAGES } from '../seo';
import './all';
import { DICTIONARIES, LOCALES, TRANSLATED_PATHS, localePath, missing, setLocale, splitLocale } from './index';
import { planText } from './plan-text';

const others = LOCALES.map(({ code }) => code).filter((code) => code !== 'en');

/** Sentences written straight into a `t('…')` call. */
function literals(): string[] {
  const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.*'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  return Object.values(sources).flatMap((source) => [...source.matchAll(/\bt\('((?:[^'\\\n]|\\.)*)'/g)].map((match) => match[1]!.replace(/\\'/g, "'")));
}

/** Sentences kept in lists and translated where they are shown, including ones behind a click. */
const listed: string[] = [
  ...FEATURES.flatMap((f) => [f.name, f.kicker, f.heading, f.lead, f.demoLabel, f.detailsTitle, ...f.steps.flatMap((s) => [s.title, s.text]), ...f.details.flatMap((d) => [d.title, d.text]), ...f.faq.flat()]),
  ...SCENES.flatMap((s) => [s.title, s.text]), ...MARQUEE.map(([, label]) => label as string), ...PLANS.flatMap((p) => [p.unit, p.line]),
  ...STYLES.flatMap((s) => [s.title, s.badge, s.text]), ...FAQ.flat(), ...ART_POINTS, ...SCENE_POINTS, ...EXPORT_CHECKS, SENTENCE, ...SEGMENTS.map((s) => s.text), ...QUESTIONS.flatMap((q) => [q.q, q.a]),
  ...PAGES.flatMap((p) => [p.title, p.before, p.key, p.after]),
  ...PUBLIC_PAGES.filter((page) => TRANSLATED_PATHS.includes(page.path)).flatMap((page) => [page.title, page.description]),
];

/** The wording GET /plans sends, read from the files the backend builds it from. */
function planWording(): string[] {
  const { plans } = JSON.parse(catalog) as { plans: Array<{ is_active: boolean; description: string; badge: string | null }> };
  const quoted = [...presentation.matchAll(/"(?:label|noun)": "([^"{}]+)"/g), ...presentation.matchAll(/"(?:basic|advanced|deep|web_pdf_reader|long_pdfs|export_markdown|priority_support)": "([^"]+)"/g)];
  return [
    ...plans.filter((plan) => plan.is_active).flatMap((plan) => [plan.description, ...(plan.badge ? [plan.badge] : [])]),
    ...quoted.map((match) => match[1]!).filter((text) => !['basic', 'premium'].includes(text)),
  ];
}

afterEach(() => { setLocale('en'); missing.clear(); });

describe('translations', () => {
  it.each(others)('%s has every sentence of the public pages', (locale) => {
    const wording = planWording();
    expect(wording).toContain('premium credits');
    const all = [...literals(), ...listed, ...wording];
    expect([...new Set(all)].filter((key) => DICTIONARIES[locale]?.[key] === undefined)).toEqual([]);
  });

  it.each(others)('%s renders every translated page without falling back to English', (locale) => {
    for (const path of TRANSLATED_PATHS) renderPage(localePath(path, locale));
    expect([...missing]).toEqual([]);
  });

  it.each(others)('%s keeps placeholders and the demo takeaway separator', (locale) => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [key, value] of Object.entries(DICTIONARIES[locale]!)) {
      expect(placeholders(value), key).toEqual(placeholders(key));
      if (key.includes(' – ')) expect(value, key).toContain(' – ');
    }
  });

  it.each(others)('%s states the same trial limits as the English FAQ', (locale) => {
    const [english, translated] = Object.entries(DICTIONARIES[locale]!).find(([key]) => key.includes('premium credits for the advanced models,'))!;
    expect(translated.match(/\d+/g)).toEqual(english.match(/\d+/g));
  });

  it('puts the limits the API words into the page language', () => {
    setLocale('ar');
    for (const text of ['800 / month', '3 / day', '5 per 7 days', 'Unlimited', 'Not included', 'Claude Opus 5.5, GPT-5.4 +3 more', 'Credits per use: Claude Opus 5.5 = 10 · +2 more']) {
      expect(planText(text)).not.toMatch(/month| day|Unlimited|Not included|more|Credits/);
    }
    expect([...missing].filter((key) => /month|day|more\b|Credits/.test(key))).toEqual([]);
  });
});

describe('addresses', () => {
  it('gives translated pages a prefix and leaves the others alone', () => {
    expect(localePath('/', 'ar')).toBe('/ar');
    expect(localePath('/pricing?x=1#top', 'ar')).toBe('/ar/pricing?x=1#top');
    expect(localePath('/#how-it-works', 'ar')).toBe('/ar#how-it-works');
    expect(localePath('/privacy', 'ar')).toBe('/privacy');
    expect(splitLocale('/ar/pricing/')).toEqual({ locale: 'ar', path: '/pricing' });
    expect(splitLocale('/ar/library')).toEqual({ locale: 'en', path: '/ar/library' });
    expect(splitLocale('/arabic')).toEqual({ locale: 'en', path: '/arabic' });
  });

  it('marks each rendered page with its language and direction, and links the other one', () => {
    const arabic = renderPage('/ar/pricing');
    expect([arabic.lang, arabic.dir]).toEqual(['ar', 'rtl']);
    expect(arabic.head).toContain('<link rel="canonical" href="https://noetixhub.com/ar/pricing" />');
    expect(arabic.head).toContain('hreflang="en" href="https://noetixhub.com/pricing"');
    expect(renderPage('/pricing').head).toContain('hreflang="ar" href="https://noetixhub.com/ar/pricing"');
    expect(renderPage('/privacy').head).not.toContain('hreflang');
  });
});
