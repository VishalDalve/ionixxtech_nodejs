import type { OrderSide, OrderWarning, SplitLine, SplitTotals } from '../../splitting/types';

/** Lifecycle state. The PoC only schedules orders, it never executes them. */
export type OrderStatus = 'SCHEDULED';

/**
 * A stored order: what we told the partner to place, and when.
 * Money and quantity values are strings so they never pass through floating point.
 * It also snapshots the quantity precision used, so changing configuration later never
 * changes how a historic order reads.
 */
export interface Order {
  id: string;
  /** Owner. Every read is scoped to it, so partners can never see each other's orders. */
  partnerId: string;
  type: OrderSide;
  status: OrderStatus;
  currency: 'USD';
  requestedAmount: string;
  modelPortfolioId?: string;
  /** Absolute execution instant (UTC). */
  executeAt: Date;
  /** Same instant with the market zone's offset, for readability. */
  executeAtMarketLocal: string;
  marketTimeZone: string;
  createdAt: Date;
  quantityDecimalPlaces: number;
  lines: SplitLine[];
  totals: SplitTotals;
  warnings: OrderWarning[];
}
