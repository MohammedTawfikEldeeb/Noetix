/** KaTeX formulas as bitmaps, so a canvas can show them exactly as the browser typesets them. */
import katex from 'katex';
import 'katex/dist/katex.min.css';
import katexCss from 'katex/dist/katex.min.css?inline';

const FONT_PX = 40;
const RASTER = 3;

interface MathImage {
  w: number;
  h: number;
  /** null when this browser cannot paint HTML into a canvas it may read back (Safari). */
  ink: HTMLCanvasElement | null;
  plain: string;
}

const cache = new Map<string, MathImage>();
const pending = new Map<string, Promise<void>>();
const tinted = new Map<string, HTMLCanvasElement>();
let cssPromise: Promise<string> | null = null;

async function dataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const blob = await (await fetch(url)).blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** KaTeX's stylesheet with the fonts formulas use written into it: an image cannot load files. */
function embeddedCss(): Promise<string> {
  cssPromise ??= (async () => {
    const face = /@font-face\s*\{[^}]*\}/g;
    const wanted = /KaTeX_(Main|Math|AMS|Size[1-4])\b/;
    const kept = await Promise.all(
      (katexCss.match(face) ?? []).filter((rule) => wanted.test(rule)).map(async (rule) => {
        const url = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(rule)?.[1];
        if (!url) return '';
        const value = (name: string, fallback: string) => new RegExp(`${name}:\\s*([^;}]+)`).exec(rule)?.[1] ?? fallback;
        return `@font-face{font-family:${value('font-family', '')};font-weight:${value('font-weight', '400')};font-style:${value('font-style', 'normal')};src:url(${await dataUrl(url)})}`;
      }),
    );
    return kept.join('') + katexCss.replace(face, '');
  })();
  cssPromise.catch(() => { cssPromise = null; });
  return cssPromise;
}

const SYMBOLS: [RegExp, string][] = [
  [/\\(?:left|right|displaystyle|quad|qquad|,|;|!|:)\s*/g, ' '],
  [/\\(?:text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, '$1'],
  [/\\alpha/g, 'α'], [/\\beta/g, 'β'], [/\\gamma/g, 'γ'], [/\\delta/g, 'δ'], [/\\Delta/g, 'Δ'], [/\\eta/g, 'η'],
  [/\\(?:var)?epsilon/g, 'ε'], [/\\theta/g, 'θ'], [/\\lambda/g, 'λ'], [/\\mu/g, 'μ'], [/\\pi/g, 'π'], [/\\sigma/g, 'σ'],
  [/\\(?:var)?phi/g, 'φ'], [/\\omega/g, 'ω'], [/\\sum/g, '∑'], [/\\prod/g, '∏'], [/\\int/g, '∫'], [/\\partial/g, '∂'],
  [/\\nabla/g, '∇'], [/\\infty/g, '∞'], [/\\cdot/g, '·'], [/\\times/g, '×'], [/\\div/g, '÷'], [/\\pm/g, '±'],
  [/\\leq?(?![a-z])/g, '≤'], [/\\geq?(?![a-z])/g, '≥'], [/\\neq?(?![a-z])/g, '≠'], [/\\approx/g, '≈'],
  [/\\(?:to|rightarrow|longrightarrow)/g, '→'], [/\\Rightarrow/g, '⇒'], [/\\in(?![a-z])/g, '∈'],
];

/** A readable one-line version, for a browser that cannot paint the real thing. */
export function plainFormula(latex: string): string {
  let out = latex;
  for (let pass = 0; pass < 3; pass += 1) {
    out = out.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)').replace(/\\sqrt\{([^{}]*)\}/g, '√($1)');
  }
  for (const [pattern, symbol] of SYMBOLS) out = out.replace(pattern, symbol);
  return out.replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();
}

/** The formula is typeset at its full size here: Safari does not enlarge HTML inside an SVG with the picture around it. */
async function paint(holder: HTMLElement, w: number, h: number): Promise<HTMLCanvasElement> {
  const body = new XMLSerializer().serializeToString(holder);
  const css = (await embeddedCss()).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * RASTER}" height="${h * RASTER}">` +
    `<foreignObject width="${w * RASTER}" height="${h * RASTER}"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${body}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w * RASTER;
  canvas.height = h * RASTER;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  ctx.getImageData(0, 0, 1, 1); // throws when the canvas can no longer be read (and so not exported)
  return canvas;
}

async function rasterize(latex: string): Promise<void> {
  const holder = document.createElement('div');
  const look = (size: number) => `display:inline-block;font-size:${FONT_PX * size}px;line-height:1.2;padding:${4 * size}px ${6 * size}px;white-space:nowrap;color:#000`;
  holder.style.cssText = `position:absolute;left:-9999px;top:0;${look(1)}`;
  holder.setAttribute('dir', 'ltr');
  holder.innerHTML = katex.renderToString(`\\displaystyle ${latex}`, { throwOnError: false, output: 'html' });
  document.body.appendChild(holder);
  try {
    await Promise.all(
      ['', 'italic '].flatMap((style) => ['Main', 'Math', 'Size1', 'Size2', 'Size3'].map((name) => document.fonts.load(`${style}${FONT_PX}px KaTeX_${name}`))),
    ).catch(() => undefined);
    const rect = holder.getBoundingClientRect();
    const w = Math.ceil(rect.width) + 4;
    const h = Math.ceil(rect.height) + 4;
    holder.style.cssText = look(RASTER);
    const ink = await paint(holder, w, h).catch(() => null);
    cache.set(latex, { w, h, ink, plain: plainFormula(latex) });
  } finally {
    holder.remove();
  }
}

export function prepareMath(latex: string): Promise<void> {
  if (cache.has(latex)) return Promise.resolve();
  let job = pending.get(latex);
  if (!job) {
    job = rasterize(latex).finally(() => pending.delete(latex));
    pending.set(latex, job);
  }
  return job;
}

export const mathImage = (latex: string): MathImage | undefined => cache.get(latex);

/** The formula in one colour of ink. */
export function mathInk(latex: string, color: string): HTMLCanvasElement | null {
  const ink = cache.get(latex)?.ink;
  if (!ink) return null;
  const key = `${color}|${latex}`;
  let canvas = tinted.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = ink.width;
    canvas.height = ink.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(ink, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    tinted.set(key, canvas);
  }
  return canvas;
}
