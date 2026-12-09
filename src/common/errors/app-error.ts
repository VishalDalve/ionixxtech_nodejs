import { ERROR_CATALOG, ErrorCode } from './error-catalog';

/** One field-level problem, returned in the `errors[]` array of an error response. */
export interface FieldError {
  /** Dotted path of the offending field, e.g. `modelPortfolio.holdings[1].weight`. */
  field: string;
  message: string;
  /** Optional rule that failed, e.g. `isIn`. Never contains the rejected value. */
  code?: string;
}

/**
 * The one error type our own code throws for expected failures.
 *
 * Usage: `throw new AppError(ErrorCode.WEIGHTS_NOT_100, 'Weights sum to 99.99, expected 100.')`.
 * The HTTP status comes from the catalog, and the message falls back to the catalog default.
 * The global exception filter turns it into an RFC 9457 problem response.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly errors?: FieldError[];

  constructor(code: ErrorCode, message?: string, errors?: FieldError[]) {
    super(message ?? ERROR_CATALOG[code].message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_CATALOG[code].status;
    this.errors = errors;
  }
}
