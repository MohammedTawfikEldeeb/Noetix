import { containsArabic } from '../../../shared/utils/text';

/** One entry per output language the settings offer. */
const LABELS: Record<string, string> = {
  en: 'Something still unclear? Ask me',
  ar: 'هل بقي شيء غير واضح؟ اسألني',
  'ar-EG': 'في حاجة لسه مش واضحة؟ اسألني',
  'ar-SA': 'باقي شي ما وضح؟ اسألني',
  es: '¿Algo no quedó claro? Pregúntame',
  fr: 'Un point reste flou ? Demandez-moi',
  de: 'Noch etwas unklar? Frag mich',
  pt: 'Ficou alguma dúvida? Me pergunte',
  hi: 'कुछ अब भी साफ़ नहीं? मुझसे पूछें',
  ja: 'まだ気になる点は？聞いてください',
  ko: '아직 헷갈리는 게 있나요? 물어보세요',
  zh: '还有哪里不清楚？问我吧',
};

/** With no chosen language, Arabic content gets the Egyptian wording and anything else English. */
export function askAnythingLabel(language: string, sample: string): string {
  return LABELS[language] ?? LABELS[containsArabic(sample) ? 'ar-EG' : 'en']!;
}

export const isRtlLabel = (label: string): boolean => containsArabic(label);
