import type { Dec, RoundingMode } from '../common/decimal/decimal';

/** Order direction. */
export const ORDER_SIDES = ['BUY', 'SELL'] as const;
export type OrderSide = (typeof ORDER_SIDES)[number];

/** Non-fatal notices attached to an order response (the order still succeeded). */
export const WarningCode = {
  ZERO_QUANTITY: 'ZERO_QUANTITY',
  PRICE_SOURCE_FALLBACK: 'PRICE_SOURCE_FALLBACK',
  CALENDAR_OUT_OF_RANGE: 'CALENDAR_OUT_OF_RANGE',
} as const;
export type WarningCode = (typeof WarningCode)[keyof typeof WarningCode];

export interface OrderWarning {
  code: WarningCode;
  message: string;
  /** Present when the warning concerns one stock. */
  symbol?: string;
}

/**
 * All tunable rules of the split. Built from configuration, so behaviour (like the number of
 * quantity decimals) changes without touching code.
 */
export interface SplitPolicy {
  /** Max decimals for share quantity (spec: configurable, e.g. 3 today and 7 later). */
  quantityDecimalPlaces: number;
  qtyRoundingBuy: RoundingMode;
  qtyRoundingSell: RoundingMode;
  /** Decimals allowed in money (USD = 2). */
  amountScale: number;
  /** What to do when the amount has more decimals than `amountScale`. */
  amountExcessPrecision: 'REJECT' | 'ROUND';
  /** Used only when `amountExcessPrecision` is ROUND. */
  amountRoundingMode: RoundingMode;
  weightScale: number;
  priceScale: number;
  minOrderAmount: Dec;
  maxOrderAmount: Dec;
  maxHoldings: number;
}

/** One stock of the model portfolio as supplied by the partner. */
export interface SplitHolding {
  symbol: string;
  /** Percentage of the portfolio, e.g. 60 means 60%. */
  weight: Dec;
  /** Partner-supplied market price. Takes priority over every other price source. */
  partnerPrice?: Dec;
}

/** Input of the split. */
export interface SplitRequest {
  type: OrderSide;
  amount: Dec;
  holdings: SplitHolding[];
}

/** A request that passed every business rule (symbols upper-cased, amount at the right scale). */
export interface NormalizedSplit {
  type: OrderSide;
  amount: Dec;
  holdings: SplitHolding[];
}

/** The price used for one symbol, with where it came from. */
export interface ResolvedPrice {
  price: Dec;
  /** `PARTNER_PROVIDED`, a provider name such as `static-a`, or `FIXED_DEFAULT`. */
  source: string;
  quotedAt: Date;
}

/** One output line. Numbers are strings so they never pass through a float. */
export interface SplitLine {
  symbol: string;
  weight: string;
  price: string;
  priceSource: string;
  quotedAt: string;
  amount: string;
  quantity: string;
}

export interface SplitTotals {
  /** Sum of line amounts. Always equals the requested amount exactly. */
  allocatedAmount: string;
  /** Sum of quantity x price. May differ slightly from the amount because of rounding. */
  estimatedNotional: string;
  /** estimatedNotional minus the requested amount (positive means we would spend more). */
  variance: string;
}

export interface SplitResult {
  lines: SplitLine[];
  totals: SplitTotals;
  warnings: OrderWarning[];
}
