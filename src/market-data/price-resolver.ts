import type { Clock } from '../common/clock/clock';
import type { Dec } from '../common/decimal/decimal';
import { AppError } from '../common/errors/app-error';
import { ErrorCode } from '../common/errors/error-catalog';
import { ScopedLogger } from '../common/logging/scoped-logger';
import { OrderWarning, ResolvedPrice, WarningCode } from '../splitting/types';
import { ProviderRouter } from './provider-router';

/** Source label for prices the partner sent in the request. */
export const PARTNER_PROVIDED = 'PARTNER_PROVIDED';
/** Source label for the last-resort fixed price. */
export const FIXED_DEFAULT = 'FIXED_DEFAULT';

/** What the resolver needs to know about each stock. */
export interface PriceRequest {
  symbol: string;
  partnerPrice?: Dec;
}

export interface PriceResolution {
  prices: Map<string, ResolvedPrice>;
  warnings: OrderWarning[];
}

/** Behaviour when no price source can answer. */
export interface PriceResolverOptions {
  /** The spec's fixed price, used as the last resort. */
  fixedPrice: Dec;
  /** `fixed` uses the fixed price (flagged with a warning). `fail` rejects the order with 503. */
  fallbackPolicy: 'fixed' | 'fail';
}

/**
 * Decides the price for each stock, in strict priority order:
 *   1. the partner-supplied price (no lookup at all),
 *   2. a quote from the provider router,
 *   3. the fixed default price (policy `fixed`) or a 503 error (policy `fail`).
 * Every result records its source, so a price is always auditable.
 */
export class PriceResolver {
  private readonly log = new ScopedLogger('PriceResolver');

  constructor(
    private readonly router: ProviderRouter,
    private readonly options: PriceResolverOptions,
    private readonly clock: Clock,
  ) {}

  /**
   * Resolves a price for every requested stock using a single provider lookup per order.
   *
   * @example await resolver.resolve([{ symbol: 'AAPL' }, { symbol: 'TSLA', partnerPrice: new D('250.10') }])
   */
  async resolve(requests: readonly PriceRequest[]): Promise<PriceResolution> {
    const now = this.clock.now();
    const prices = new Map<string, ResolvedPrice>();
    const warnings: OrderWarning[] = [];

    const needLookup: string[] = [];
    for (const request of requests) {
      if (request.partnerPrice) {
        prices.set(request.symbol, {
          price: request.partnerPrice,
          source: PARTNER_PROVIDED,
          quotedAt: now,
        });
      } else {
        needLookup.push(request.symbol);
      }
    }
    if (needLookup.length === 0) return { prices, warnings };

    const routed = await this.router.quote(needLookup);
    const unpriced: string[] = [];
    for (const symbol of needLookup) {
      const quote = routed?.quotes.get(symbol);
      if (routed && quote) {
        prices.set(symbol, {
          price: quote.price,
          source: routed.provider,
          quotedAt: quote.quotedAt,
        });
      } else {
        unpriced.push(symbol);
      }
    }
    if (unpriced.length === 0) return { prices, warnings };

    if (this.options.fallbackPolicy === 'fail') {
      this.log.error('resolve', 'no price available and fallback policy is fail', {
        symbols: unpriced.length,
      });
      throw new AppError(ErrorCode.PRICE_UNAVAILABLE);
    }
    for (const symbol of unpriced) {
      prices.set(symbol, { price: this.options.fixedPrice, source: FIXED_DEFAULT, quotedAt: now });
      warnings.push({
        code: WarningCode.PRICE_SOURCE_FALLBACK,
        symbol,
        message: `${symbol}: no price source answered, the fixed default price was used.`,
      });
    }
    this.log.warn('resolve', 'fixed default price used for symbols without a quote', {
      symbols: unpriced.length,
    });
    return { prices, warnings };
  }
}
