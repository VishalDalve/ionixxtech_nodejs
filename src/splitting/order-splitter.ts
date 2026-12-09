import { D, Dec, formatMinimal, toDecimalRounding } from '../common/decimal/decimal';
import { AppError, FieldError } from '../common/errors/app-error';
import { ErrorCode } from '../common/errors/error-catalog';
import { allocateByLargestRemainder } from './allocator';
import { computeQuantity } from './quantity';
import {
  NormalizedSplit,
  OrderWarning,
  ResolvedPrice,
  SplitHolding,
  SplitLine,
  SplitPolicy,
  SplitRequest,
  SplitResult,
  WarningCode,
} from './types';

const ONE_HUNDRED = new D(100);

/**
 * Pure business logic that turns "amount + model portfolio + prices" into per-stock amounts and
 * share quantities. No framework, no I/O, no clock: given the same input it always returns the
 * same output, which makes it simple to test (including with property-based tests).
 *
 * Two steps, so price lookups (slow, can fail) only happen for requests that are already valid:
 *   1. {@link validate}: enforce every business rule, normalise the input.
 *   2. {@link split}: compute amounts, quantities and totals once prices are known.
 */
export class OrderSplitter {
  constructor(private readonly policy: SplitPolicy) {}

  /** Quantity decimals in force. Stored on each order as a snapshot. */
  get quantityDecimalPlaces(): number {
    return this.policy.quantityDecimalPlaces;
  }

  /**
   * Enforces every business rule and returns a normalised request.
   * Throws a 422 `AppError` with a specific code when a rule is broken.
   *
   * @example splitter.validate({ type: 'BUY', amount: new D('100'), holdings: [...] })
   */
  validate(request: SplitRequest): NormalizedSplit {
    const holdings = this.normalizeHoldings(request.holdings);
    const amount = this.normalizeAmount(request.amount);
    return { type: request.type, amount, holdings };
  }

  /**
   * Allocates the amount across holdings (exact cents) and converts each share to a quantity.
   * `prices` must contain every symbol of the request.
   *
   * @example splitter.split(normalized, new Map([['AAPL', { price, source, quotedAt }]]))
   */
  split(request: NormalizedSplit, prices: ReadonlyMap<string, ResolvedPrice>): SplitResult {
    const { amountScale, quantityDecimalPlaces } = this.policy;
    const rounding =
      request.type === 'BUY' ? this.policy.qtyRoundingBuy : this.policy.qtyRoundingSell;
    const amounts = allocateByLargestRemainder(
      request.amount,
      request.holdings.map((h) => h.weight),
      amountScale,
    );

    const warnings: OrderWarning[] = [];
    let notional = new D(0);
    let nonZeroLines = 0;

    const lines: SplitLine[] = request.holdings.map((holding, i) => {
      const resolved = prices.get(holding.symbol);
      if (!resolved) throw new Error(`Missing resolved price for ${holding.symbol}`); // programming error
      const quantity = computeQuantity(amounts[i], resolved.price, quantityDecimalPlaces, rounding);
      notional = notional.plus(quantity.times(resolved.price));
      if (quantity.isZero()) {
        warnings.push({
          code: WarningCode.ZERO_QUANTITY,
          symbol: holding.symbol,
          message: `${holding.symbol}: the allocated amount is too small for any quantity at ${quantityDecimalPlaces} decimal places.`,
        });
      } else {
        nonZeroLines += 1;
      }
      return {
        symbol: holding.symbol,
        weight: holding.weight.toFixed(),
        price: resolved.price.toFixed(),
        priceSource: resolved.source,
        quotedAt: resolved.quotedAt.toISOString(),
        amount: amounts[i].toFixed(amountScale),
        quantity: quantity.toFixed(quantityDecimalPlaces),
      };
    });

    if (nonZeroLines === 0) throw new AppError(ErrorCode.ALL_QUANTITIES_ZERO);

    return {
      lines,
      warnings,
      totals: {
        allocatedAmount: amounts.reduce((sum, a) => sum.plus(a), new D(0)).toFixed(amountScale),
        estimatedNotional: formatMinimal(notional, amountScale),
        variance: formatMinimal(notional.minus(request.amount), amountScale),
      },
    };
  }

  /** Validates symbols, weights, prices and the 100% total. Returns holdings with upper-cased symbols. */
  private normalizeHoldings(input: SplitHolding[]): SplitHolding[] {
    const { maxHoldings, weightScale, priceScale } = this.policy;
    if (input.length === 0) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A model portfolio needs at least one holding.',
      );
    }
    if (input.length > maxHoldings) {
      throw new AppError(
        ErrorCode.TOO_MANY_HOLDINGS,
        `A portfolio may contain at most ${maxHoldings} holdings (received ${input.length}).`,
      );
    }

    const holdings = input.map((h) => ({ ...h, symbol: h.symbol.trim().toUpperCase() }));
    const problems: FieldError[] = [];

    holdings.forEach((h, i) => {
      const base = `modelPortfolio.holdings[${i}]`;
      if (h.weight.lte(0)) {
        problems.push({ field: `${base}.weight`, message: 'weight must be greater than 0' });
      } else if (h.weight.decimalPlaces() > weightScale) {
        problems.push({
          field: `${base}.weight`,
          message: `weight allows at most ${weightScale} decimal places`,
        });
      }
      if (h.partnerPrice) {
        if (h.partnerPrice.lte(0)) {
          problems.push({ field: `${base}.price`, message: 'price must be greater than 0' });
        } else if (h.partnerPrice.decimalPlaces() > priceScale) {
          problems.push({
            field: `${base}.price`,
            message: `price allows at most ${priceScale} decimal places`,
          });
        }
      }
    });
    if (problems.length > 0) {
      const onlyPriceProblems = problems.every((p) => p.field.endsWith('.price'));
      throw new AppError(
        onlyPriceProblems ? ErrorCode.INVALID_PRICE : ErrorCode.INVALID_WEIGHT,
        undefined,
        problems,
      );
    }

    const seen = new Set<string>();
    const duplicates: FieldError[] = [];
    holdings.forEach((h, i) => {
      if (seen.has(h.symbol)) {
        duplicates.push({
          field: `modelPortfolio.holdings[${i}].symbol`,
          message: `${h.symbol} appears more than once`,
        });
      }
      seen.add(h.symbol);
    });
    if (duplicates.length > 0)
      throw new AppError(ErrorCode.DUPLICATE_SYMBOL, undefined, duplicates);

    const sum = holdings.reduce((total, h) => total.plus(h.weight), new D(0));
    if (!sum.eq(ONE_HUNDRED)) {
      throw new AppError(
        ErrorCode.WEIGHTS_NOT_100,
        `Holding weights sum to ${sum.toFixed()}, expected 100.`,
        [{ field: 'modelPortfolio.holdings', message: 'weights must sum to 100' }],
      );
    }
    return holdings;
  }

  /** Applies the amount-precision policy (reject or round) and the min/max range. */
  private normalizeAmount(input: Dec): Dec {
    const {
      amountScale,
      amountExcessPrecision,
      amountRoundingMode,
      minOrderAmount,
      maxOrderAmount,
    } = this.policy;
    let amount = input;
    if (amount.decimalPlaces() > amountScale) {
      if (amountExcessPrecision === 'REJECT') {
        throw new AppError(
          ErrorCode.AMOUNT_PRECISION_EXCEEDED,
          `The amount allows at most ${amountScale} decimal places.`,
          [{ field: 'amount', message: `amount allows at most ${amountScale} decimal places` }],
        );
      }
      amount = amount.toDecimalPlaces(amountScale, toDecimalRounding(amountRoundingMode));
    }
    if (amount.lt(minOrderAmount) || amount.gt(maxOrderAmount)) {
      throw new AppError(
        ErrorCode.AMOUNT_OUT_OF_RANGE,
        `The amount must be between ${minOrderAmount.toFixed()} and ${maxOrderAmount.toFixed()}.`,
        [
          {
            field: 'amount',
            message: `amount must be between ${minOrderAmount.toFixed()} and ${maxOrderAmount.toFixed()}`,
          },
        ],
      );
    }
    return amount;
  }
}
