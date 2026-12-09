import fc from 'fast-check';
import { D } from '../common/decimal/decimal';
import { AppError } from '../common/errors/app-error';
import { ErrorCode } from '../common/errors/error-catalog';
import { OrderSplitter } from './order-splitter';
import { holdings, makePolicy } from './policy.fixture';
import { OrderSide, ResolvedPrice, SplitHolding, SplitPolicy, WarningCode } from './types';

const NOW = new Date('2026-12-14T15:00:00Z');

/** Prices every symbol at `price` unless the holding carries a partner price. */
function pricesFor(list: SplitHolding[], price = '100'): Map<string, ResolvedPrice> {
  return new Map(
    list.map((h) => [
      h.symbol.toUpperCase(),
      {
        price: h.partnerPrice ?? new D(price),
        source: h.partnerPrice ? 'PARTNER_PROVIDED' : 'static-a',
        quotedAt: NOW,
      },
    ]),
  );
}

function run(
  type: OrderSide,
  amount: string,
  list: SplitHolding[],
  policy: Partial<SplitPolicy> = {},
  price = '100',
) {
  const splitter = new OrderSplitter(makePolicy(policy));
  const normalized = splitter.validate({ type, amount: new D(amount), holdings: list });
  return splitter.split(normalized, pricesFor(normalized.holdings, price));
}

function errorOf(fn: () => unknown): AppError {
  try {
    fn();
  } catch (err) {
    return err as AppError;
  }
  throw new Error('expected the call to throw');
}

describe('OrderSplitter', () => {
  describe('the example from the brief: USD 100 into AAPL 60% / TSLA 40%', () => {
    const result = run('BUY', '100', holdings(['AAPL', '60'], ['TSLA', '40']));

    it('returns $60 and $40 and 0.6 / 0.4 shares at the fixed $100 price', () => {
      expect(result.lines.map((l) => [l.symbol, l.amount, l.quantity])).toEqual([
        ['AAPL', '60.00', '0.600'],
        ['TSLA', '40.00', '0.400'],
      ]);
    });

    it('reports exact totals and zero variance', () => {
      expect(result.totals).toEqual({
        allocatedAmount: '100.00',
        estimatedNotional: '100.00',
        variance: '0.00',
      });
      expect(result.warnings).toEqual([]);
    });
  });

  describe('quantity rounding', () => {
    const tsla = holdings(['TSLA', '100', '250.10']);

    it('BUY rounds the quantity UP (default) and reports the overspend as positive variance', () => {
      const result = run('BUY', '40', tsla);
      expect(result.lines[0].quantity).toBe('0.160'); // 40 / 250.10 = 0.15993...
      expect(result.totals.variance).toBe('0.016');
    });

    it('SELL rounds the quantity DOWN (default) and reports a negative variance', () => {
      const result = run('SELL', '40', tsla);
      expect(result.lines[0].quantity).toBe('0.159');
      expect(Number(result.totals.variance)).toBeLessThan(0);
    });

    it('the rounding direction per side is configurable', () => {
      const result = run('BUY', '40', tsla, { qtyRoundingBuy: 'DOWN' });
      expect(result.lines[0].quantity).toBe('0.159');
    });

    it('honours the configured number of quantity decimals (0, 3, 7)', () => {
      const one = holdings(['AAPL', '100']);
      expect(run('BUY', '100', one, { quantityDecimalPlaces: 0 }, '3').lines[0].quantity).toBe(
        '34',
      );
      expect(run('BUY', '100', one, { quantityDecimalPlaces: 3 }, '3').lines[0].quantity).toBe(
        '33.334',
      );
      expect(run('BUY', '100', one, { quantityDecimalPlaces: 7 }, '3').lines[0].quantity).toBe(
        '33.3333334',
      );
    });
  });

  describe('amounts', () => {
    it('keeps the allocated total exactly equal to the requested amount on awkward splits', () => {
      const result = run('BUY', '100.01', holdings(['A', '33.33'], ['B', '33.33'], ['C', '33.34']));
      expect(result.totals.allocatedAmount).toBe('100.01');
    });

    it('rejects an amount with too many decimals by default', () => {
      const err = errorOf(() => run('BUY', '100.88776', holdings(['AAPL', '100'])));
      expect(err.code).toBe(ErrorCode.AMOUNT_PRECISION_EXCEEDED);
    });

    it('can round instead (HALF_EVEN, the banking default): 100.125 -> 100.12', () => {
      const result = run('BUY', '100.125', holdings(['AAPL', '100']), {
        amountExcessPrecision: 'ROUND',
      });
      expect(result.totals.allocatedAmount).toBe('100.12');
    });

    it('can round HALF_UP: 100.125 -> 100.13', () => {
      const result = run('BUY', '100.125', holdings(['AAPL', '100']), {
        amountExcessPrecision: 'ROUND',
        amountRoundingMode: 'HALF_UP',
      });
      expect(result.totals.allocatedAmount).toBe('100.13');
    });

    it.each([['0.99'], ['100000000.01']])('rejects the out-of-range amount %s', (amount) => {
      expect(errorOf(() => run('BUY', amount, holdings(['AAPL', '100']))).code).toBe(
        ErrorCode.AMOUNT_OUT_OF_RANGE,
      );
    });
  });

  describe('portfolio rules', () => {
    it('rejects weights that do not sum to exactly 100 and names the sum', () => {
      const err = errorOf(() =>
        run('BUY', '100', holdings(['A', '33.33'], ['B', '33.33'], ['C', '33.33'])),
      );
      expect(err.code).toBe(ErrorCode.WEIGHTS_NOT_100);
      expect(err.message).toContain('99.99');
    });

    it('rejects duplicate symbols, ignoring case', () => {
      const err = errorOf(() => run('BUY', '100', holdings(['AAPL', '50'], ['aapl', '50'])));
      expect(err.code).toBe(ErrorCode.DUPLICATE_SYMBOL);
      expect(err.errors?.[0].field).toBe('modelPortfolio.holdings[1].symbol');
    });

    it('upper-cases symbols in the output', () => {
      expect(run('BUY', '100', holdings(['aapl', '100'])).lines[0].symbol).toBe('AAPL');
    });

    it('rejects a zero weight and too many weight decimals', () => {
      expect(errorOf(() => run('BUY', '100', holdings(['A', '0'], ['B', '100']))).code).toBe(
        ErrorCode.INVALID_WEIGHT,
      );
      expect(
        errorOf(() => run('BUY', '100', holdings(['A', '33.33333'], ['B', '66.66667']))).code,
      ).toBe(ErrorCode.INVALID_WEIGHT);
    });

    it('rejects a partner price that is zero or too precise', () => {
      expect(errorOf(() => run('BUY', '100', holdings(['A', '100', '0']))).code).toBe(
        ErrorCode.INVALID_PRICE,
      );
      expect(errorOf(() => run('BUY', '100', holdings(['A', '100', '1.23456']))).code).toBe(
        ErrorCode.INVALID_PRICE,
      );
    });

    it('rejects an empty portfolio and one with more holdings than allowed', () => {
      expect(errorOf(() => run('BUY', '100', [])).code).toBe(ErrorCode.VALIDATION_FAILED);
      const err = errorOf(() =>
        run('BUY', '100', holdings(['A', '50'], ['B', '50']), { maxHoldings: 1 }),
      );
      expect(err.code).toBe(ErrorCode.TOO_MANY_HOLDINGS);
    });
  });

  describe('prices', () => {
    it('uses the partner price in the maths and records its source', () => {
      const result = run('BUY', '100', holdings(['AAPL', '60'], ['TSLA', '40', '250']));
      const tsla = result.lines[1];
      expect([tsla.price, tsla.priceSource, tsla.quantity]).toEqual([
        '250',
        'PARTNER_PROVIDED',
        '0.160',
      ]);
    });

    it('throws a plain Error (a bug, not a client error) when a price is missing', () => {
      const splitter = new OrderSplitter(makePolicy());
      const normalized = splitter.validate({
        type: 'BUY',
        amount: new D('100'),
        holdings: holdings(['AAPL', '100']),
      });
      expect(() => splitter.split(normalized, new Map())).toThrow('Missing resolved price');
    });
  });

  describe('zero quantities', () => {
    it('warns for a line that rounds to zero but still returns the order', () => {
      const result = run('SELL', '1', holdings(['BIG', '99.9999'], ['TINY', '0.0001']));
      expect(result.lines[1].quantity).toBe('0.000');
      expect(result.warnings).toEqual([
        expect.objectContaining({ code: WarningCode.ZERO_QUANTITY, symbol: 'TINY' }),
      ]);
    });

    it('rejects the order when every line rounds to zero', () => {
      const err = errorOf(() =>
        run('SELL', '0.01', holdings(['AAPL', '100']), { minOrderAmount: new D('0.01') }),
      );
      expect(err.code).toBe(ErrorCode.ALL_QUANTITIES_ZERO);
    });
  });

  it('exposes the configured quantity precision (stored with each order)', () => {
    expect(new OrderSplitter(makePolicy({ quantityDecimalPlaces: 7 })).quantityDecimalPlaces).toBe(
      7,
    );
  });

  describe('property: for any valid portfolio the invariants hold', () => {
    const portfolioArb = fc
      .uniqueArray(fc.integer({ min: 1, max: 999_999 }), { minLength: 0, maxLength: 9 })
      .map((cuts) => {
        const sorted = [0, ...cuts.sort((a, b) => a - b), 1_000_000];
        return sorted.slice(1).map((c, i) => new D(c - sorted[i]).div(10_000));
      });
    const priceArb = fc.integer({ min: 1, max: 5_000_000 }).map((n) => new D(n).div(10_000)); // 0.0001 .. 500
    const centsArb = fc.integer({ min: 100, max: 50_000_000_00 });

    it.each<OrderSide>(['BUY', 'SELL'])(
      '%s: lines sum to the amount; rounding goes the configured way',
      (side) => {
        fc.assert(
          fc.property(portfolioArb, priceArb, centsArb, (weights, price, cents) => {
            const amount = new D(cents).div(100);
            const list: SplitHolding[] = weights.map((weight, i) => ({ symbol: `S${i}`, weight }));
            const splitter = new OrderSplitter(makePolicy());
            const normalized = splitter.validate({ type: side, amount, holdings: list });
            const prices = new Map(
              list.map((h) => [h.symbol, { price, source: 'p', quotedAt: NOW }]),
            );
            let result;
            try {
              result = splitter.split(normalized, prices);
            } catch (err) {
              // A SELL so small that every line rounds down to zero shares is correctly rejected.
              expect(side).toBe('SELL');
              expect((err as AppError).code).toBe(ErrorCode.ALL_QUANTITIES_ZERO);
              return;
            }

            const allocated = result.lines.reduce((s, l) => s.plus(l.amount), new D(0));
            expect(allocated.eq(amount)).toBe(true);
            for (const line of result.lines) {
              const notional = new D(line.quantity).times(price);
              if (side === 'BUY') expect(notional.gte(line.amount)).toBe(true);
              else expect(notional.lte(line.amount)).toBe(true);
            }
          }),
          { numRuns: 300 },
        );
      },
    );
  });
});
