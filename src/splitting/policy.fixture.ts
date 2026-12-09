import { D } from '../common/decimal/decimal';
import type { SplitHolding, SplitPolicy } from './types';

/**
 * Test fixtures for the splitting domain (not used by production code).
 * `makePolicy` returns the project's default policy; override only what a test cares about.
 */
export function makePolicy(overrides: Partial<SplitPolicy> = {}): SplitPolicy {
  return {
    quantityDecimalPlaces: 3,
    qtyRoundingBuy: 'UP',
    qtyRoundingSell: 'DOWN',
    amountScale: 2,
    amountExcessPrecision: 'REJECT',
    amountRoundingMode: 'HALF_EVEN',
    weightScale: 4,
    priceScale: 4,
    minOrderAmount: new D('1'),
    maxOrderAmount: new D('100000000'),
    maxHoldings: 50,
    ...overrides,
  };
}

/**
 * Builds holdings from `[symbol, weight, price?]` tuples.
 * @example holdings(['AAPL', '60'], ['TSLA', '40', '250.10'])
 */
export function holdings(...rows: [string, string, string?][]): SplitHolding[] {
  return rows.map(([symbol, weight, price]) => ({
    symbol,
    weight: new D(weight),
    ...(price ? { partnerPrice: new D(price) } : {}),
  }));
}
