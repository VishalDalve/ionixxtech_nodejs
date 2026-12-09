import Decimal from 'decimal.js';
import { AppError, FieldError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-catalog';

/**
 * Isolated Decimal constructor used for ALL money and quantity math.
 *
 * Why: JavaScript floats cannot represent 0.1 exactly (0.1 + 0.2 !== 0.3). A cloned constructor
 * keeps our precision and rounding settings from leaking into any other library.
 * 40 significant digits is far beyond what any order needs, so intermediate results stay exact.
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

/** Instance type of {@link D}. */
export type Dec = Decimal;

/** Rounding modes we expose through configuration. */
export type RoundingMode = 'UP' | 'DOWN' | 'HALF_UP' | 'HALF_EVEN';

/**
 * Maps our rounding-mode names onto decimal.js constants.
 * UP means "away from zero", DOWN means "towards zero" (for the positive numbers we handle: ceil / floor).
 */
export function toDecimalRounding(mode: RoundingMode): Decimal.Rounding {
  switch (mode) {
    case 'UP':
      return Decimal.ROUND_UP;
    case 'DOWN':
      return Decimal.ROUND_DOWN;
    case 'HALF_UP':
      return Decimal.ROUND_HALF_UP;
    case 'HALF_EVEN':
      return Decimal.ROUND_HALF_EVEN;
  }
}

/** A plain, non-negative decimal literal: digits with an optional fraction. No exponent, no sign. */
const PLAIN_DECIMAL = /^\d{1,20}(\.\d{1,20})?$/;

/**
 * Turns a JSON string or number into its decimal text, or `undefined` if it is not a plain decimal.
 * Numbers go through `String()`, so exponent forms such as `1e21` or `1e-7` are rejected.
 */
function toPlainText(value: unknown): string | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    const text = String(value);
    return PLAIN_DECIMAL.test(text) ? text : undefined;
  }
  if (typeof value === 'string') return PLAIN_DECIMAL.test(value) ? value : undefined;
  return undefined;
}

/**
 * Checks whether a JSON value is an acceptable decimal input (used by request validation).
 *
 * @example isDecimalInput('100.50') // true
 * @example isDecimalInput('1e3')    // false
 */
export function isDecimalInput(value: unknown): boolean {
  return toPlainText(value) !== undefined;
}

/**
 * Parses a JSON string/number into a Decimal. Throws a 400 AppError for anything that is not a
 * plain decimal (NaN, Infinity, exponent form, negative sign, text).
 *
 * @param field Name used in the error message, e.g. `amount`.
 * @example parseDecimalInput('100.50', 'amount') // Decimal(100.5)
 */
export function parseDecimalInput(value: unknown, field: string): Dec {
  const text = toPlainText(value);
  if (text === undefined) {
    const detail: FieldError = { field, message: `${field} must be a plain decimal number` };
    throw new AppError(ErrorCode.VALIDATION_FAILED, undefined, [detail]);
  }
  return new D(text);
}

/**
 * Formats a decimal with at least `minPlaces` decimals but never drops significant digits.
 *
 * @example formatMinimal(new D('100.016'), 2) // '100.016'
 * @example formatMinimal(new D('100'), 2)     // '100.00'
 */
export function formatMinimal(value: Dec, minPlaces: number): string {
  return value.toFixed(Math.max(minPlaces, value.decimalPlaces()));
}
