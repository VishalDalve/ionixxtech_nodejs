import type { OrderSide } from '../../splitting/types';
import type { Order } from '../domain/order';
import { InMemoryOrdersRepository } from './in-memory-orders.repository';

let counter = 0;
/** Builds a minimal stored order. Each call is one minute later than the previous. */
function makeOrder(partnerId: string, type: OrderSide = 'BUY', id = `order-${++counter}`): Order {
  return {
    id,
    partnerId,
    type,
    status: 'SCHEDULED',
    currency: 'USD',
    requestedAmount: '100.00',
    executeAt: new Date('2026-12-14T14:30:00Z'),
    executeAtMarketLocal: '2026-12-14T09:30:00.000-05:00',
    marketTimeZone: 'America/New_York',
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, counter)),
    quantityDecimalPlaces: 3,
    lines: [],
    totals: { allocatedAmount: '100.00', estimatedNotional: '100.00', variance: '0.00' },
    warnings: [],
  };
}

describe('InMemoryOrdersRepository', () => {
  let repo: InMemoryOrdersRepository;
  beforeEach(() => {
    counter = 0;
    repo = new InMemoryOrdersRepository(100);
  });

  it('stores and finds an order by id', async () => {
    const order = makeOrder('A');
    await repo.save(order);
    expect(await repo.findById('A', order.id)).toBe(order);
  });

  it("does not reveal another partner's order (tenant isolation)", async () => {
    const order = makeOrder('A');
    await repo.save(order);
    expect(await repo.findById('B', order.id)).toBeUndefined();
    expect((await repo.list('B', {}, 1, 10)).total).toBe(0);
  });

  it('returns undefined for an unknown id', async () => {
    expect(await repo.findById('A', 'nope')).toBeUndefined();
  });

  describe('list', () => {
    beforeEach(async () => {
      for (let i = 0; i < 5; i += 1) await repo.save(makeOrder('A', i % 2 === 0 ? 'BUY' : 'SELL'));
      await repo.save(makeOrder('B'));
    });

    it("returns newest first and counts only the partner's orders", async () => {
      const { items, total } = await repo.list('A', {}, 1, 10);
      expect(total).toBe(5);
      expect(items.map((o) => o.id)).toEqual([
        'order-5',
        'order-4',
        'order-3',
        'order-2',
        'order-1',
      ]);
    });

    it('paginates: page 2 of size 2', async () => {
      const { items, total } = await repo.list('A', {}, 2, 2);
      expect(total).toBe(5);
      expect(items.map((o) => o.id)).toEqual(['order-3', 'order-2']);
    });

    it('returns an empty page (not an error) beyond the last page', async () => {
      const { items, total } = await repo.list('A', {}, 9, 2);
      expect(items).toEqual([]);
      expect(total).toBe(5);
    });

    it('filters by type', async () => {
      const { items, total } = await repo.list('A', { type: 'SELL' }, 1, 10);
      expect(total).toBe(2);
      expect(items.every((o) => o.type === 'SELL')).toBe(true);
    });

    it('filters by time range: from is inclusive, to is exclusive', async () => {
      const from = new Date(Date.UTC(2026, 11, 1, 0, 2)); // order-2 created exactly here
      const to = new Date(Date.UTC(2026, 11, 1, 0, 4)); // order-4 created exactly here
      const { items } = await repo.list('A', { from, to }, 1, 10);
      expect(items.map((o) => o.id)).toEqual(['order-3', 'order-2']);
    });
  });

  it('evicts the OLDEST order when the capacity is exceeded', async () => {
    const small = new InMemoryOrdersRepository(2);
    await small.save(makeOrder('A', 'BUY', 'first'));
    await small.save(makeOrder('A', 'BUY', 'second'));
    await small.save(makeOrder('A', 'BUY', 'third'));
    expect(await small.findById('A', 'first')).toBeUndefined();
    expect((await small.list('A', {}, 1, 10)).items.map((o) => o.id)).toEqual(['third', 'second']);
  });
});
