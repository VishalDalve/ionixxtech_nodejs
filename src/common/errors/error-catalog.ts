/**
 * Error catalog: the single source of truth for every machine-readable error code the API can return.
 *
 * Why: clients branch on `code` (stable) rather than on message text (changes). Keeping status,
 * title and default message together means every endpoint reports an error the same way.
 */

/** All error codes exposed to API clients. */
export const ErrorCode = {
  // 400-class: the request itself is wrong
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  MALFORMED_REQUEST: 'MALFORMED_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NOT_FOUND: 'NOT_FOUND',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  CLIENT_ERROR: 'CLIENT_ERROR',
  // 422: well-formed request that breaks a business rule
  WEIGHTS_NOT_100: 'WEIGHTS_NOT_100',
  INVALID_WEIGHT: 'INVALID_WEIGHT',
  INVALID_PRICE: 'INVALID_PRICE',
  DUPLICATE_SYMBOL: 'DUPLICATE_SYMBOL',
  TOO_MANY_HOLDINGS: 'TOO_MANY_HOLDINGS',
  AMOUNT_PRECISION_EXCEEDED: 'AMOUNT_PRECISION_EXCEEDED',
  AMOUNT_OUT_OF_RANGE: 'AMOUNT_OUT_OF_RANGE',
  ALL_QUANTITIES_ZERO: 'ALL_QUANTITIES_ZERO',
  // throttling and server side
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  PRICE_UNAVAILABLE: 'PRICE_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Status, title and default message for one error code. */
export interface ErrorDefinition {
  readonly status: number;
  readonly title: string;
  readonly message: string;
}

export const ERROR_CATALOG: Readonly<Record<ErrorCode, ErrorDefinition>> = {
  VALIDATION_FAILED: {
    status: 400,
    title: 'Request validation failed',
    message: 'The request contains invalid or missing fields.',
  },
  MALFORMED_REQUEST: {
    status: 400,
    title: 'Malformed request',
    message: 'The request could not be parsed.',
  },
  UNAUTHORIZED: {
    status: 401,
    title: 'Unauthorized',
    message: 'A valid API key is required.',
  },
  NOT_FOUND: {
    status: 404,
    title: 'Not found',
    message: 'The requested resource was not found.',
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    title: 'Idempotency conflict',
    message: 'This Idempotency-Key was already used with a different request body.',
  },
  PAYLOAD_TOO_LARGE: {
    status: 413,
    title: 'Payload too large',
    message: 'The request body exceeds the allowed size.',
  },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415,
    title: 'Unsupported media type',
    message: 'Content-Type must be application/json.',
  },
  CLIENT_ERROR: {
    status: 400,
    title: 'Client error',
    message: 'The request could not be processed.',
  },
  WEIGHTS_NOT_100: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'Holding weights must sum to exactly 100.',
  },
  INVALID_WEIGHT: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'A holding weight is not allowed.',
  },
  INVALID_PRICE: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'A holding price is not allowed.',
  },
  DUPLICATE_SYMBOL: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'Each symbol may appear only once in a portfolio.',
  },
  TOO_MANY_HOLDINGS: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'The portfolio has more holdings than allowed.',
  },
  AMOUNT_PRECISION_EXCEEDED: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'The amount has more decimal places than allowed.',
  },
  AMOUNT_OUT_OF_RANGE: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'The amount is outside the allowed range.',
  },
  ALL_QUANTITIES_ZERO: {
    status: 422,
    title: 'Unprocessable entity',
    message: 'The amount is too small to buy or sell any share quantity.',
  },
  TOO_MANY_REQUESTS: {
    status: 429,
    title: 'Too many requests',
    message: 'Rate limit exceeded. Retry later.',
  },
  INTERNAL_ERROR: {
    status: 500,
    title: 'Internal server error',
    message: 'An unexpected error occurred.',
  },
  PRICE_UNAVAILABLE: {
    status: 503,
    title: 'Service unavailable',
    message: 'Price data is temporarily unavailable.',
  },
};

/**
 * Picks a generic error code for an HTTP status that did not come from our own code
 * (framework or Fastify errors such as 404 route-not-found or 413 body-too-large).
 *
 * @example codeForStatus(413) // 'PAYLOAD_TOO_LARGE'
 */
export function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return ErrorCode.MALFORMED_REQUEST;
    case 401:
      return ErrorCode.UNAUTHORIZED;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 413:
      return ErrorCode.PAYLOAD_TOO_LARGE;
    case 415:
      return ErrorCode.UNSUPPORTED_MEDIA_TYPE;
    case 429:
      return ErrorCode.TOO_MANY_REQUESTS;
    default:
      return status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.CLIENT_ERROR;
  }
}
