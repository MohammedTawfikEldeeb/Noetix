/**
 * A library address ends in the video, page or PDF it shows. Analytics needs to know that a
 * library item was opened, not which one.
 */
export function redactLibraryIds(value: string): string {
  return value.replace(/(\/library\/(?:youtube|webpage|pdf)\/)[^/?#]+/g, '$1_');
}

export function redactProperties<T extends Record<string, unknown>>(properties: T): T {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [key, typeof value === 'string' ? redactLibraryIds(value) : value]),
  ) as T;
}
