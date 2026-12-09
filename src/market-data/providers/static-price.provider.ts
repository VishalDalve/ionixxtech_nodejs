import type { Clock } from '../../common/clock/clock';
import type { Dec } from '../../common/decimal/decimal';
import { PriceProvider, PriceQuote } from './price-provider';

/**
 * Offline, deterministic price source: a small catalog of per-symbol prices plus a default.
 *
 * Why it exists: the assignment fixes every price at $100, and a live market-data API would add
 * API keys, rate limits and network latency to a proof of concept. This class stands in for a real
 * vendor so routing, failover and timeouts can be demonstrated and tested without a network.
 */
export class StaticPriceProvider implements PriceProvider {
  /**
   * @param name           Provider name shown as `priceSource`.
   * @param defaultPrice   Price for any symbol not in `overrides`.
   * @param overrides      Per-symbol prices (symbols upper-case).
   * @param clock          Source of `quotedAt`.
   */
  constructor(
    readonly name: string,
    private readonly defaultPrice: Dec,
    private readonly overrides: Readonly<Record<string, Dec>>,
    private readonly clock: Clock,
  ) {}

  /** Returns a quote for every requested symbol. */
  async getQuotes(symbols: readonly string[]): Promise<PriceQuote[]> {
    const quotedAt = this.clock.now();
    return symbols.map((symbol) => ({
      symbol,
      price: this.overrides[symbol] ?? this.defaultPrice,
      quotedAt,
    }));
  }
}
