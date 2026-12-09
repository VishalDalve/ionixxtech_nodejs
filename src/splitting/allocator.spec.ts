import fc from 'fast-check';
import { D } from '../common/decimal/decimal';
import { allocateByLargestRemainder } from './allocator';

const toStrings = (values: { toFixed(dp: number): string }[], dp = 2) =>
  values.map((v) => v.toFixed(dp));
const sum = (values: InstanceType<typeof D>[]) => values.reduce((a, b) => a.plus(b), new D(0));

describe('allocateByLargestRemainder', () => {
  it('splits evenly when the maths is exact (60/40 of 100)', () => {
    const result = allocateByLargestRemainder(new D('100'), [new D('60'), new D('40')], 2);
    expect(toStrings(result)).toEqual(['60.00', '40.00']);
  });

  it('never loses a cent: 100.00 over 33.33/33.33/33.34 still totals 100.00', () => {
    const result = allocateByLargestRemainder(
      new D('100.01'),
      [new D('33.33'), new D('33.33'), new D('33.34')],
      2,
    );
    expect(sum(result).toFixed(2)).toBe('100.01');
  });

  it('gives the leftover cent to the largest remainder', () => {
    // 0.10 over 3 equal-ish weights: 3.333.. cents each -> one share gets the extra cent (the heaviest)
    const result = allocateByLargestRemainder(
      new D('0.10'),
      [new D('33.34'), new D('33.33'), new D('33.33')],
      2,
    );
    expect(toStrings(result)).toEqual(['0.04', '0.03', '0.03']);
  });

  it('breaks exact ties by the earlier holding (deterministic)', () => {
    const result = allocateByLargestRemainder(new D('0.02'), [new D('50'), new D('50')], 2);
    expect(toStrings(result)).toEqual(['0.01', '0.01']);
    const odd = allocateByLargestRemainder(new D('0.01'), [new D('50'), new D('50')], 2);
    expect(toStrings(odd)).toEqual(['0.01', '0.00']);
  });

  it('supports other scales (0 and 4 decimals)', () => {
    expect(
      toStrings(
        allocateByLargestRemainder(new D('10'), [new D('1'), new D('1'), new D('1')], 0),
        0,
      ),
    ).toEqual(['4', '3', '3']);
    expect(
      sum(allocateByLargestRemainder(new D('1'), [new D('1'), new D('1'), new D('1')], 4)).toFixed(
        4,
      ),
    ).toBe('1.0000');
  });

  it('rejects a total with more decimals than the scale (programming error)', () => {
    expect(() => allocateByLargestRemainder(new D('1.005'), [new D('100')], 2)).toThrow(
      /more than 2 decimals/,
    );
  });

  describe('property: the parts always add up to the total exactly', () => {
    // Weights are built from random cut points so they always sum to exactly 100 (4 decimals).
    const weightsArb = fc
      .uniqueArray(fc.integer({ min: 1, max: 999_999 }), { minLength: 0, maxLength: 12 })
      .map((cuts) => {
        const sorted = [0, ...cuts.sort((a, b) => a - b), 1_000_000];
        return sorted.slice(1).map((c, i) => new D(c - sorted[i]).div(10_000));
      })
      .filter((weights) => weights.every((w) => w.gt(0)));
    const cents = fc.integer({ min: 1, max: 100_000_000_00 });

    it('sum(parts) === total, and no part is negative', () => {
      fc.assert(
        fc.property(weightsArb, cents, (weights, totalCents) => {
          const total = new D(totalCents).div(100);
          const parts = allocateByLargestRemainder(total, weights, 2);
          expect(sum(parts).eq(total)).toBe(true);
          expect(parts.every((p) => p.gte(0) && p.decimalPlaces() <= 2)).toBe(true);
        }),
        { numRuns: 500 },
      );
    });
  });
});
