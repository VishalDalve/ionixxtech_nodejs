import { registerDecorator, ValidationOptions } from 'class-validator';
import { isDecimalInput } from '../decimal/decimal';
import { isRfc3339WithOffset } from '../time/rfc3339';

/**
 * class-validator decorator: the field must be a plain decimal as a JSON string or number
 * (no exponent, sign, NaN or Infinity).
 *
 * Why custom: the built-in number validators accept floats and exponent forms, which are unsafe
 * for money. The message never echoes the rejected value.
 *
 * @example @IsDecimalInput() amount: string | number;
 */
export function IsDecimalInput(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isDecimalInput',
      target: target.constructor,
      propertyName: propertyName as string,
      options: {
        message: `${String(propertyName)} must be a plain decimal number (string or number)`,
        ...options,
      },
      validator: { validate: (value: unknown) => isDecimalInput(value) },
    });
  };
}

/**
 * class-validator decorator: the field must be an RFC 3339 timestamp WITH `Z` or an offset.
 * Offset-less and date-only values are rejected because they are ambiguous across time zones.
 *
 * @example @IsRfc3339() from?: string;
 */
export function IsRfc3339(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isRfc3339',
      target: target.constructor,
      propertyName: propertyName as string,
      options: {
        message: `${String(propertyName)} must be an RFC 3339 timestamp with Z or an offset, e.g. 2026-12-14T09:30:00Z`,
        ...options,
      },
      validator: { validate: (value: unknown) => isRfc3339WithOffset(value) },
    });
  };
}
