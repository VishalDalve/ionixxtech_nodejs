import type { ValidationError } from 'class-validator';
import { AppError, FieldError } from './app-error';
import { ErrorCode } from './error-catalog';

/**
 * Builds a dotted/bracketed path for nested validation errors.
 *
 * @example joinPath('modelPortfolio.holdings', '0') // 'modelPortfolio.holdings[0]'
 */
function joinPath(parent: string, property: string): string {
  if (/^\d+$/.test(property)) return `${parent}[${property}]`;
  return parent ? `${parent}.${property}` : property;
}

/** Recursively collects every failed rule of one ValidationError tree into `out`. */
function collect(error: ValidationError, parentPath: string, out: FieldError[]): void {
  const path = joinPath(parentPath, error.property);
  for (const [rule, message] of Object.entries(error.constraints ?? {})) {
    out.push({ field: path, code: rule, message });
  }
  for (const child of error.children ?? []) collect(child, path, out);
}

/**
 * Flattens class-validator's nested error tree into a simple list of `{field, code, message}`.
 *
 * Why: the default output is awkward for nested bodies (arrays of holdings). Flat paths are easy
 * for clients to map back to the input. The rejected *value* is never included, so nothing
 * sensitive can leak into responses or logs.
 */
export function flattenValidationErrors(errors: ValidationError[]): FieldError[] {
  const out: FieldError[] = [];
  for (const error of errors) collect(error, '', out);
  return out;
}

/**
 * `ValidationPipe` exceptionFactory. Turns validation failures into our standard AppError (400).
 *
 * Usage: `new ValidationPipe({ exceptionFactory: validationExceptionFactory })`.
 */
export function validationExceptionFactory(errors: ValidationError[]): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, undefined, flattenValidationErrors(errors));
}
