import { D, Dec } from '../common/decimal/decimal';

/**
 * Splits `total` across `weights` so the parts add up to `total` EXACTLY, using the
 * largest-remainder method on the smallest currency unit (cents for scale 2).
 *
 * Why not just round each share? Splitting $100 three ways gives 33.33 + 33.33 + 33.33 = 99.99.
 * Largest remainder floors every share, then hands the leftover cents, one each, to the shares
 * that lost the most to flooring. Ties go to the larger weight, then the earlier holding, so the
 * result is deterministic.
 *
 * @param total   Amount to split. Must already have at most `scale` decimals.
 * @param weights Positive weights (they do not need to sum to 100; shares are proportional).
 * @param scale   Decimals of the currency (2 for USD).
 * @returns One amount per weight, same order, each with `scale` decimals, summing to `total`.
 * @example allocateByLargestRemainder(new D('100'), [new D('33.34'), new D('33.33'), new D('33.33')], 2)
 *          // ['33.34', '33.33', '33.33']
 */
export function allocateByLargestRemainder(total: Dec, weights: Dec[], scale: number): Dec[] {
  const unit = new D(10).pow(scale);
  const totalUnits = total.times(unit);
  if (!totalUnits.isInteger()) {
    throw new Error(`allocateByLargestRemainder: total has more than ${scale} decimals`);
  }
  const weightSum = weights.reduce((sum, w) => sum.plus(w), new D(0));

  const shares = weights.map((weight, index) => {
    const exact = totalUnits.times(weight).div(weightSum);
    const floor = exact.floor();
    return { index, weight, floor, remainder: exact.minus(floor) };
  });

  const allocatedUnits = shares.reduce((sum, s) => sum.plus(s.floor), new D(0));
  const leftover = totalUnits.minus(allocatedUnits).toNumber(); // always 0 <= leftover < weights.length

  const byPriority = [...shares].sort(
    (a, b) =>
      b.remainder.comparedTo(a.remainder) || b.weight.comparedTo(a.weight) || a.index - b.index,
  );
  const bonusUnits = new Set(byPriority.slice(0, leftover).map((s) => s.index));

  return shares.map((s) => (bonusUnits.has(s.index) ? s.floor.plus(1) : s.floor).div(unit));
}
