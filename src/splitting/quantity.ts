import { Dec, RoundingMode, toDecimalRounding } from '../common/decimal/decimal';

/**
 * Number of shares that `amount` buys (or sells) at `price`, rounded to the allowed decimals.
 *
 * Rounding direction is a business setting: BUY rounds UP and SELL rounds DOWN by default, so a
 * BUY can slightly exceed the amount (at most `price x 10^-decimalPlaces`). Callers report this
 * difference as `variance`.
 *
 * @example computeQuantity(new D('40'), new D('250.10'), 3, 'UP')  // 0.160
 * @example computeQuantity(new D('40'), new D('250.10'), 3, 'DOWN') // 0.159
 */
export function computeQuantity(
  amount: Dec,
  price: Dec,
  decimalPlaces: number,
  rounding: RoundingMode,
): Dec {
  return amount.div(price).toDecimalPlaces(decimalPlaces, toDecimalRounding(rounding));
}
