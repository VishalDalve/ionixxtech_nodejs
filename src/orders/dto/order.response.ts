import type { OrderSide, OrderWarning, SplitLine, SplitTotals } from '../../splitting/types';
import type { Order, OrderStatus } from '../domain/order';

/** JSON shape returned for one order. All timestamps are UTC ISO 8601 strings. */
export interface OrderResponse {
  id: string;
  type: OrderSide;
  status: OrderStatus;
  currency: 'USD';
  requestedAmount: string;
  modelPortfolioId?: string;
  executeAt: string;
  executeAtMarketLocal: string;
  marketTimeZone: string;
  createdAt: string;
  quantityDecimalPlaces: number;
  lines: SplitLine[];
  totals: SplitTotals;
  warnings: OrderWarning[];
}

/** Pagination block of the history response. */
export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrevious: boolean;
}

export interface OrderListResponse {
  data: OrderResponse[];
  pagination: PaginationMeta;
}

/**
 * Converts the stored order into the public JSON shape. The internal `partnerId` is never exposed.
 *
 * @example toOrderResponse(order).executeAt // '2026-12-14T14:30:00.000Z'
 */
export function toOrderResponse(order: Order): OrderResponse {
  return {
    id: order.id,
    type: order.type,
    status: order.status,
    currency: order.currency,
    requestedAmount: order.requestedAmount,
    ...(order.modelPortfolioId ? { modelPortfolioId: order.modelPortfolioId } : {}),
    executeAt: order.executeAt.toISOString(),
    executeAtMarketLocal: order.executeAtMarketLocal,
    marketTimeZone: order.marketTimeZone,
    createdAt: order.createdAt.toISOString(),
    quantityDecimalPlaces: order.quantityDecimalPlaces,
    lines: order.lines,
    totals: order.totals,
    warnings: order.warnings,
  };
}

/**
 * Builds the pagination block.
 *
 * @example buildPagination(1, 20, 45) // { page: 1, limit: 20, total: 45, totalPages: 3, hasNext: true, hasPrevious: false }
 */
export function buildPagination(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = Math.ceil(total / limit);
  return { page, limit, total, totalPages, hasNext: page < totalPages, hasPrevious: page > 1 };
}
