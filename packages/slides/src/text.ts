/**
 * Text to HTML for slides. Every string from a deck passes through `esc` first, so no markup
 * from the model or the user ever reaches the page.
 */

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value: string): string => String(value).replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

/*
 * In a right-to-left deck, each run of Latin text is isolated so the browser keeps its order
 * ("println!" stays "println!") and each word is kept whole, never broken at a hyphen
 * ("rust-analyzer"). Runs on escaped text, so entities such as &#39; are part of a word.
 */
const TOKEN = "\\.?[A-Za-z0-9_](?:[A-Za-z0-9_.\\-:/!&#;'’]*[A-Za-z0-9_!])?";
const LATIN_RUN = new RegExp(`${TOKEN}(?:\\s+${TOKEN})*`, 'g');

export function isolate(html: string, rtl: boolean): string {
  if (!rtl) return html;
  return html.replace(LATIN_RUN, (run) => `<bdi>${run.replace(/\S+/g, (word) => `<span class="nw">${word}</span>`)}</bdi>`);
}

/** Plain text. */
export const text = (value: string, rtl: boolean): string => isolate(esc(value), rtl);

/** Text where `*a word*` is the highlighted part, drawn by each theme in its own way. */
export const rich = (value: string, rtl: boolean): string =>
  isolate(esc(value), rtl).replace(/\*([^*]+?)\*/g, '<em class="hl">$1</em>');

/** The text without its highlight marks, for titles shown outside a slide. */
export const plain = (value: string): string => value.replace(/\*([^*]+?)\*/g, '$1');

const KEYWORDS = [
  'fn', 'let', 'mut', 'const', 'var', 'def', 'function', 'return', 'if', 'else', 'elif', 'for', 'while', 'loop', 'match',
  'import', 'from', 'export', 'class', 'struct', 'enum', 'impl', 'trait', 'pub', 'use', 'mod', 'async', 'await', 'new',
  'public', 'private', 'static', 'void', 'int', 'string', 'bool', 'true', 'false', 'null', 'None', 'True', 'False', 'self',
  'this', 'type', 'interface', 'package', 'func', 'go', 'try', 'catch', 'except', 'raise', 'throw', 'in', 'of', 'with', 'as',
  'select', 'SELECT', 'FROM', 'WHERE', 'INSERT', 'UPDATE', 'DELETE', 'JOIN',
];
const CODE_TOKEN = new RegExp(
  [
    '(\\/\\/.*$|#(?!\\[).*$|--\\s.*$)', // comments
    '("(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\]){0,80}\'|`[^`]*`)', // strings
    '\\b(\\d+(?:\\.\\d+)?)\\b', // numbers
    '\\b([A-Za-z_]\\w*!)', // macros
    `\\b(${KEYWORDS.join('|')})\\b`, // keywords
  ].join('|'),
  'g',
);

/** One line of code with a light, language-neutral highlight. */
export function highlightCode(line: string): string {
  let out = '';
  let last = 0;
  for (const match of line.matchAll(CODE_TOKEN)) {
    const index = match.index ?? 0;
    out += esc(line.slice(last, index));
    const [token, comment, string, number, macro] = match;
    const kind = comment ? 'o' : string ? 's' : number ? 'n' : macro ? 'm' : 'k';
    out += `<span class="t-${kind}">${esc(token)}</span>`;
    last = index + token.length;
  }
  return out + esc(line.slice(last));
}

/** A terminal line: `$ command` gets a prompt, anything else reads as output. */
export function terminalLine(line: string): string {
  return /^\$\s/.test(line) ? `<span class="t-p">$</span> ${esc(line.slice(2))}` : `<span class="t-o">${esc(line)}</span>`;
}
