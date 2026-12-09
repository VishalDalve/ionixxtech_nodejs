import { DateTime } from 'luxon';

/**
 * RFC 3339 timestamp that MUST carry an explicit `Z` or numeric offset.
 * Offset-less values and date-only values are rejected because they would force us to guess a zone.
 */
const RFC3339_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;

/**
 * True when `value` is a real calendar instant written as RFC 3339 with `Z` or an offset.
 *
 * @example isRfc3339WithOffset('2026-12-14T09:30:00-05:00') // true
 * @example isRfc3339WithOffset('2026-12-14')                // false (date only)
 * @example isRfc3339WithOffset('2026-12-14T09:30:00')       // false (no offset)
 */
export function isRfc3339WithOffset(value: unknown): value is string {
  if (typeof value !== 'string' || !RFC3339_WITH_OFFSET.test(value)) return false;
  return DateTime.fromISO(value, { setZone: true }).isValid;
}

/**
 * Parses a validated RFC 3339 string into a JS Date (an absolute UTC instant).
 * Call only after {@link isRfc3339WithOffset} returned true.
 */
export function parseRfc3339(value: string): Date {
  return DateTime.fromISO(value, { setZone: true }).toJSDate();
}
