import type { DocumentUnit } from './document-html';

/**
 * Places measured units on pages of a fixed content height.
 *
 * - A unit marked `breakBefore` starts a new page.
 * - A `keepWithNext` unit moves to the next page rather than end one.
 * - The first row of a table on a page also pays for the table's header row.
 * - A unit taller than a page is shown in slices, one page each.
 */

export type PlacedUnit = { index: number; offset?: number; clip?: number };
export type Page = PlacedUnit[];

export type Measured = {
  units: readonly DocumentUnit[];
  heights: readonly number[];
  /** Header row plus the table's padding, paid once per table per page. */
  tableOverhead: (table: number) => number;
};

export function paginate({ units, heights, tableOverhead }: Measured, pageHeight: number): Page[] {
  const pages: Page[] = [[]];
  let used = 0;
  const current = () => pages[pages.length - 1]!;
  const newPage = () => { if (current().length) pages.push([]); used = 0; };

  const startsGroup = (index: number) => {
    const row = units[index]!.row;
    if (!row) return false;
    const previous = current()[current().length - 1];
    return !previous || units[previous.index]!.row?.table !== row.table;
  };
  const cost = (index: number, opensGroup: boolean) => heights[index]! + (opensGroup && units[index]!.row ? tableOverhead(units[index]!.row!.table) : 0);

  units.forEach((unit, index) => {
    if (unit.breakBefore) newPage();
    let height = cost(index, startsGroup(index));
    const next = index + 1 < units.length ? cost(index + 1, Boolean(units[index + 1]!.row) && !unit.row) : 0;
    // Keep a heading with the start of what follows it, if that much fits on a page at all.
    const keep = unit.keepWithNext && !units[index + 1]?.breakBefore && height + next <= pageHeight ? next : 0;
    if (used > 0 && used + height + keep > pageHeight) {
      newPage();
      height = cost(index, true);
    }
    if (height <= pageHeight) {
      current().push({ index });
      used += height;
      return;
    }
    // Taller than a page: one slice per page.
    for (let offset = 0; offset < height; offset += pageHeight) {
      if (offset > 0) newPage();
      const clip = Math.min(pageHeight, height - offset);
      current().push({ index, offset, clip });
      used = clip;
    }
  });
  return pages.filter((page) => page.length);
}
