import type { OrderSide } from '../../splitting/types';
import type { Order } from '../domain/order';

/** Optional filters for listing history. `from` is inclusive, `to` is exclusive. */
export interface OrderListFilter {
  type?: OrderSide;
  from?: Date;
  to?: Date;
}

/** One page of results plus the total number of matches (for pagination metadata). */
export interface OrderPage {
  items: Order[];
  total: number;
}

/**
 * Storage contract for orders (a "port").
 *
 * Why an abstract class: the business code depends on this contract, not on a storage technology.
 * The PoC plugs in an in-memory implementation; production would plug in PostgreSQL without
 * touching `OrdersService` (Dependency Inversion). The abstract class is also the NestJS token.
 *
 * Every method takes `partnerId`, so tenant isolation is enforced at the storage boundary.
 */
export abstract class OrdersRepository {
  /** Stores a new order. */
  abstract save(order: Order): Promise<void>;

  /** Finds one order owned by `partnerId`, or undefined. */
  abstract findById(partnerId: string, id: string): Promise<Order | undefined>;

  /**
   * Lists the partner's orders, newest first.
   * @param page  1-based page number.
   * @param limit Page size.
   */
  abstract list(
    partnerId: string,
    filter: OrderListFilter,
    page: number,
    limit: number,
  ): Promise<OrderPage>;
}
