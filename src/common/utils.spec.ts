import { FixedClock } from './clock/fixed-clock';
import { SystemClock } from './clock/clock';
import { sha256Hex, stableStringify } from './crypto/hash';
import {
  D,
  formatMinimal,
  isDecimalInput,
  parseDecimalInput,
  toDecimalRounding,
} from './decimal/decimal';
import { AppError } from './errors/app-error';
import { ErrorCode, codeForStatus } from './errors/error-catalog';
import { flattenValidationErrors } from './errors/validation-exception.factory';
import { isRfc3339WithOffset, parseRfc3339 } from './time/rfc3339';

describe('decimal helpers', () => {
  it('is exact where floats are not (0.1 + 0.2)', () => {
    expect(new D('0.1').plus('0.2').eq('0.3')).toBe(true);
    expect(0.1 + 0.2 === 0.3).toBe(false);
  });

  it.each([['100'], ['100.50'], [100], [100.5], ['0.0001']])(
    'accepts %p as a decimal input',
    (value) => {
      expect(isDecimalInput(value)).toBe(true);
    },
  );

  it.each([
    ['1e3'],
    [1e21],
    [1e-7],
    ['-5'],
    [-5],
    ['+5'],
    ['abc'],
    [''],
    [' 5'],
    [NaN],
    [Infinity],
    [null],
    [undefined],
    [{}],
    [true],
    ['5.'],
  ])('rejects %p', (value) => {
    expect(isDecimalInput(value)).toBe(false);
  });

  it('parses to an exact Decimal and rejects bad input with a 400 AppError', () => {
    expect(parseDecimalInput('100.10', 'amount').toFixed()).toBe('100.1');
    const error = (() => {
      try {
        parseDecimalInput('1e3', 'amount');
      } catch (e) {
        return e as AppError;
      }
    })();
    expect(error?.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(error?.errors?.[0].field).toBe('amount');
  });

  it('formats with at least the minimum decimals but never drops digits', () => {
    expect(formatMinimal(new D('100'), 2)).toBe('100.00');
    expect(formatMinimal(new D('100.016'), 2)).toBe('100.016');
  });

  it('maps rounding mode names to decimal.js modes', () => {
    expect(new D('1.5').toDecimalPlaces(0, toDecimalRounding('UP')).toFixed()).toBe('2');
    expect(new D('1.9').toDecimalPlaces(0, toDecimalRounding('DOWN')).toFixed()).toBe('1');
    expect(new D('2.5').toDecimalPlaces(0, toDecimalRounding('HALF_UP')).toFixed()).toBe('3');
    expect(new D('2.5').toDecimalPlaces(0, toDecimalRounding('HALF_EVEN')).toFixed()).toBe('2');
  });
});

describe('RFC 3339 timestamps', () => {
  it.each([
    ['2026-12-14T09:30:00Z'],
    ['2026-12-14T09:30:00-05:00'],
    ['2026-12-14T09:30:00.123+05:30'],
    ['2026-12-14T09:30Z'],
  ])('accepts %s', (value) => expect(isRfc3339WithOffset(value)).toBe(true));

  it.each([
    ['2026-12-14'],
    ['2026-12-14T09:30:00'],
    ['2026-13-45T00:00:00Z'],
    ['yesterday'],
    [''],
    [20261214],
    [null],
  ])('rejects %p (date-only, no offset, invalid or not text)', (value) =>
    expect(isRfc3339WithOffset(value)).toBe(false),
  );

  it('normalises any offset to the same absolute instant', () => {
    expect(parseRfc3339('2026-12-14T09:30:00-05:00').toISOString()).toBe(
      '2026-12-14T14:30:00.000Z',
    );
  });
});

describe('hash helpers', () => {
  it('sha256Hex is the standard digest', () => {
    expect(sha256Hex('demo-key')).toBe(
      'c48a01f49fd0f2cc404bc3cbbc80e91457a3d41bb429a695243de4c61794155c',
    );
  });

  it('stableStringify ignores key order but keeps array order', () => {
    expect(stableStringify({ b: 1, a: { d: 1, c: 2 } })).toBe(
      stableStringify({ a: { c: 2, d: 1 }, b: 1 }),
    );
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });
});

describe('clocks', () => {
  it('SystemClock returns the current time', () => {
    expect(Math.abs(new SystemClock().now().getTime() - Date.now())).toBeLessThan(1000);
  });

  it('FixedClock stands still until moved', () => {
    const clock = new FixedClock('2026-12-14T15:00:00Z');
    expect(clock.now().toISOString()).toBe('2026-12-14T15:00:00.000Z');
    clock.advance(1000);
    expect(clock.now().toISOString()).toBe('2026-12-14T15:00:01.000Z');
    clock.set('2027-01-01T00:00:00Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('error catalog', () => {
  it('AppError takes status and default message from the catalog, or a custom message', () => {
    expect(new AppError(ErrorCode.UNAUTHORIZED)).toMatchObject({
      status: 401,
      message: 'A valid API key is required.',
    });
    expect(new AppError(ErrorCode.UNAUTHORIZED, 'API key expired').message).toBe('API key expired');
  });

  it.each([
    [400, 'MALFORMED_REQUEST'],
    [401, 'UNAUTHORIZED'],
    [404, 'NOT_FOUND'],
    [413, 'PAYLOAD_TOO_LARGE'],
    [415, 'UNSUPPORTED_MEDIA_TYPE'],
    [429, 'TOO_MANY_REQUESTS'],
    [418, 'CLIENT_ERROR'],
    [502, 'INTERNAL_ERROR'],
  ])('maps HTTP %i to %s', (status, code) => expect(codeForStatus(status)).toBe(code));

  it('flattens nested validation errors to dotted/bracketed paths without values', () => {
    const flat = flattenValidationErrors([
      {
        property: 'modelPortfolio',
        children: [
          {
            property: 'holdings',
            children: [
              {
                property: '0',
                children: [
                  {
                    property: 'weight',
                    constraints: { isDecimalInput: 'weight must be a plain decimal number' },
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(flat).toEqual([
      {
        field: 'modelPortfolio.holdings[0].weight',
        code: 'isDecimalInput',
        message: 'weight must be a plain decimal number',
      },
    ]);
  });
});
