import { formatNumber, getLocale, t } from './index';

/**
 * GET /plans words its limits in English ("800 / month", "Credits per use: … +3 more").
 * This puts those generated shapes into the page's language; anything else goes through `t`.
 */
export function planText(text: string): string {
  if (getLocale() === 'en') return text;
  const counted = /^([\d,]+)( \/ month| \/ day| per 7 days)$/.exec(text);
  if (counted) return t(`{n}${counted[2]}`, { n: formatNumber(Number(counted[1]!.replace(/,/g, ''))) });
  if (/^[\d,]+ (MB|GB)$/.test(text)) return isolate(text);
  const credits = /^Credits per use: (.+)$/.exec(text);
  if (credits) return t('Credits per use: {list}', { list: names(credits[1]!, ' · ') });
  if (/\+\d+ more$|, /.test(text)) return names(text, ', ');
  return t(text);
}

/** Keeps "500 MB" or a model's name in its own reading order inside a right-to-left line. */
const isolate = (text: string) => `⁦${text}⁩`;

/** A list of model names from the API, each kept whole, with its "+3 more" translated. */
function names(list: string, separator: ' · ' | ', '): string {
  const rest = /(?: · | )\+(\d+) more$/.exec(list);
  const shown = (rest ? list.slice(0, rest.index) : list).split(separator).map(isolate).join(separator === ', ' ? t(', ') : separator);
  return rest ? `${shown}${separator === ' · ' ? separator : ' '}${t('+{n} more', { n: rest[1]! })}` : shown;
}
