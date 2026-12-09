import { ScopedLogger } from '../../common/logging/scoped-logger';
import type { Order } from '../domain/order';
import { OrderListFilter, OrderPage, OrdersRepository } from './orders.repository';

/**
 * In-memory order store. Data lives only as long as the process (a spec requirement: nothing
 * survives a restart).
 *
 * Bounded: once `maxOrders` is reached the OLDEST order is evicted, so memory use cannot grow
 * without limit. A JS Map keeps insertion order, which doubles as our chronological order.
 * Listing scans the map, which is fine for the bounded size (10k by default).
 */
export class InMemoryOrdersRepository extends OrdersRepository {
  private readonly log = new ScopedLogger('InMemoryOrdersRepository');
  private readonly orders = new Map<string, Order>();

  /** @param maxOrders Maximum number of orders kept in memory. */
  constructor(private readonly maxOrders: number) {
    super();
  }

  async save(order: Order): Promise<void> {
    this.orders.set(order.id, order);
    if (this.orders.size > this.maxOrders) {
      const oldest = this.orders.keys().next().value as string;
      this.orders.delete(oldest);
      this.log.debug('save', 'capacity reached, oldest order evicted', { evictedOrderId: oldest });
    }
    this.log.debug('save', 'order stored', { orderId: order.id, stored: this.orders.size });
  }

  async findById(partnerId: string, id: string): Promise<Order | undefined> {
    const order = this.orders.get(id);
    return order && order.partnerId === partnerId ? order : undefined;
  }

  async list(
    partnerId: string,
    filter: OrderListFilter,
    page: number,
    limit: number,
  ): Promise<OrderPage> {
    const matches: Order[] = [];
    // Newest first: iterate the insertion-ordered map backwards.
    for (const order of [...this.orders.values()].reverse()) {
      if (order.partnerId !== partnerId) continue;
      if (filter.type && order.type !== filter.type) continue;
      if (filter.from && order.createdAt < filter.from) continue;
      if (filter.to && order.createdAt >= filter.to) continue;
      matches.push(order);
    }
    const start = (page - 1) * limit;
    return { items: matches.slice(start, start + limit), total: matches.length };
  }
}
