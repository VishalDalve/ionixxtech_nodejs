import type { Dec } from '../../common/decimal/decimal';

/** One price for one symbol at a point in time. */
export interface PriceQuote {
  symbol: string;
  price: Dec;
  quotedAt: Date;
}

/**
 * Contract every price source implements (Open/Closed principle: add a new source by writing a
 * new class, without touching the router or the order code).
 *
 * Batch-oriented on purpose: one call per order instead of one per stock, which keeps usage
 * of rate-limited upstream APIs low.
 */
export interface PriceProvider {
  /** Unique, human-readable name, recorded as `priceSource` on each order line. */
  readonly name: string;
  /**
   * Returns quotes for the symbols it can price. Symbols it cannot price are simply omitted.
   * Rejects when the source itself is unavailable.
   */
  getQuotes(symbols: readonly string[]): Promise<PriceQuote[]>;
}
