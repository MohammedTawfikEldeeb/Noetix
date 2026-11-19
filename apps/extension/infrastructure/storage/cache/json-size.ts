const encoder = new TextEncoder();

/** UTF-8 byte size of a value's JSON form — the same measure Chrome uses for quotas. */
export function jsonByteSize(value: unknown): number {
  const json = JSON.stringify(value);
  return json === undefined ? 0 : encoder.encode(json).length;
}
