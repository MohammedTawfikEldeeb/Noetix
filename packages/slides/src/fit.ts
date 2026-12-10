/**
 * Auto-fit: when a slide's text runs past its space (a long title, an edited card), shrink the
 * slide's text in small steps, down to 70% of its designed size. Works at any display scale:
 * every measurement is a ratio of the slide's own box.
 */

const MIN_SCALE = 0.7;
const STEP = 0.94;
/** Content must end above the footer: 610 of the 720 canvas pixels. */
const CONTENT_BOTTOM = 610 / 720;
const DECOR = '.nx-bg,.nx-progress,.nx-foot,.nx-ghost,.nx-orb,.nx-qmark';

export type FitResult = { scale: number; overflows: boolean };

function overflowing(slide: HTMLElement): boolean {
  const box = slide.getBoundingClientRect();
  if (!box.height) return false;
  const limit = box.top + box.height * CONTENT_BOTTOM + 1;
  const right = box.right + 1;
  const left = box.left - 1;
  for (const child of Array.from(slide.children) as HTMLElement[]) {
    if (child.matches(DECOR)) continue;
    const rect = child.getBoundingClientRect();
    if (rect.bottom > limit || rect.right > right || rect.left < left) return true;
  }
  // Boxes with a fixed size (cards, columns, code) overflow inside themselves.
  for (const element of Array.from(slide.querySelectorAll<HTMLElement>('.nx-card,.nx-col,.nx-win pre,.nx-node,[data-field]'))) {
    if (element.scrollHeight > element.clientHeight + 2 || element.scrollWidth > element.clientWidth + 2) {
      if (getComputedStyle(element).overflow !== 'visible' || element.matches('.nx-card,.nx-col')) return true;
    }
  }
  return false;
}

/** Shrinks the slide's text until it fits. Call after the slide is in the page with its fonts loaded. */
export function fitSlide(slide: HTMLElement): FitResult {
  const targets = Array.from(slide.querySelectorAll<HTMLElement>('[data-field],.nx-kicker,.nx-label,.nx-take li,.nx-steps li,.nx-col li,.nx-bullets li'));
  for (const element of targets) element.style.fontSize = '';
  if (!overflowing(slide)) return { scale: 1, overflows: false };

  const base = targets.map((element) => parseFloat(getComputedStyle(element).fontSize) || 0);
  let scale = 1;
  while (scale * STEP >= MIN_SCALE - 0.001) {
    scale *= STEP;
    targets.forEach((element, index) => {
      if (base[index]) element.style.fontSize = `${(base[index]! * scale).toFixed(2)}px`;
    });
    if (!overflowing(slide)) return { scale, overflows: false };
  }
  return { scale, overflows: true };
}

/** Fits every slide inside `root`. */
export function fitAll(root: ParentNode): void {
  for (const slide of Array.from(root.querySelectorAll<HTMLElement>('.nx-slide'))) fitSlide(slide);
}
