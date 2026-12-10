import { useEffect, useState } from 'react';

/**
 * The language a text is written in, from the browser's own detector
 * (`i18n.detectLanguage`, offline, nothing is sent anywhere). Used to say what "Auto"
 * will write in: the source's own language.
 */

const SAMPLE_LENGTH = 4000;
/** Below this share of the text, the guess is not shown. */
const MIN_PERCENTAGE = 60;

export function detectLanguage(text: string): Promise<string | null> {
  const sample = text.replace(/\s+/g, ' ').trim().slice(0, SAMPLE_LENGTH);
  if (sample.length < 20 || typeof chrome.i18n?.detectLanguage !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      chrome.i18n.detectLanguage(sample, (result) => {
        const top = result?.languages?.[0];
        resolve(top && top.language !== 'und' && (result.isReliable || top.percentage >= MIN_PERCENTAGE) ? top.language : null);
      });
    } catch {
      resolve(null);
    }
  });
}

/** A language code's name in that language: 'ar' → "العربية", 'fr' → "Français". */
export function nativeLanguageName(code: string): string | null {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (!name || name === code) return null;
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return null;
  }
}

/** The detected language's own name, or null while unknown. */
export function useDetectedLanguageName(text: string | undefined, enabled: boolean): string | null {
  const [name, setName] = useState<string | null>(null);
  const sample = enabled ? (text ?? '').slice(0, SAMPLE_LENGTH) : '';
  useEffect(() => {
    if (!sample) { setName(null); return undefined; }
    let live = true;
    void detectLanguage(sample).then((code) => { if (live) setName(code ? nativeLanguageName(code) : null); });
    return () => { live = false; };
  }, [sample]);
  return name;
}
