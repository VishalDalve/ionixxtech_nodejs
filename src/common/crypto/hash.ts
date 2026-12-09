import { createHash } from 'node:crypto';

/**
 * SHA-256 of a string as lowercase hex. Used to hash API keys and fingerprint request bodies.
 *
 * @example sha256Hex('demo-key') // 'c48a01f4...'
 */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * JSON.stringify with object keys sorted, so equal data always produces equal text
 * regardless of the key order the client used. Used for idempotency fingerprints.
 *
 * @example stableStringify({ b: 1, a: 2 }) // '{"a":2,"b":1}'
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** Recursively sorts object keys; arrays keep their order because order is meaningful there. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, inner]) => [key, sortKeys(inner)]),
    );
  }
  return value;
}
