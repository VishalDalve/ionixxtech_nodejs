import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Clock } from '../common/clock/clock';
import { sha256Hex, stableStringify } from '../common/crypto/hash';
import { parseDecimalInput } from '../common/decimal/decimal';
import { AppError } from '../common/errors/app-error';
import { ErrorCode } from '../common/errors/error-catalog';
import { ScopedLogger } from '../common/logging/scoped-logger';
import { parseRfc3339 } from '../common/time/rfc3339';
import { MarketCalendar } from '../market-calendar/market-calendar';
import { PriceResolver } from '../market-data/price-resolver';
import { OrderSplitter } from '../splitting/order-splitter';
import type { SplitRequest } from '../splitting/types';
import type { Order } from './domain/order';
import type { CreateOrderDto } from './dto/create-order.dto';
import type { ListOrdersQueryDto } from './dto/list-orders.query.dto';
import { OrderListResponse, buildPagination, toOrderResponse } from './dto/order.response';
import { IdempotencyStore } from './idempotency/idempotency.store';
import { OrdersRepository } from './repository/orders.repository';

/** Result of creating an order. `replayed` is true when an idempotent retry returned the original. */
export interface CreateOrderResult {
  order: Order;
  replayed: boolean;
}

/** Idempotency keys: printable, bounded, no spaces (they appear in logs and headers). */
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

/**
 * Orchestrates the order use cases. It holds NO business rules itself; it coordinates the
 * collaborators that do (Single Responsibility):
 *   splitter (rules and math) -> price resolver (prices) -> market calendar (when) -> repository (store).
 * Each collaborator is injected, so each can be replaced or faked in tests.
 */
@Injectable()
export class OrdersService {
  private readonly log = new ScopedLogger('OrdersService');

  constructor(
    private readonly repository: OrdersRepository,
    private readonly splitter: OrderSplitter,
    private readonly priceResolver: PriceResolver,
    private readonly calendar: MarketCalendar,
    private readonly idempotency: IdempotencyStore,
    private readonly clock: Clock,
  ) {}

  /**
   * Creates (schedules) an order for `partnerId`. With an `Idempotency-Key`, retries are safe.
   *
   * @example await service.create('partnerA', dto, 'b0a3-...')
   */
  async create(
    partnerId: string,
    dto: CreateOrderDto,
    idempotencyKey?: string,
  ): Promise<CreateOrderResult> {
    if (idempotencyKey === undefined) {
      return { order: await this.createOrder(partnerId, dto), replayed: false };
    }
    if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, undefined, [
        {
          field: 'Idempotency-Key',
          message: 'must be 1-128 characters of A-Z, a-z, 0-9, "_", ".", ":" or "-"',
        },
      ]);
    }
    const { value, replayed } = await this.idempotency.run(
      `${partnerId}:${idempotencyKey}`,
      sha256Hex(stableStringify(dto)),
      () => this.createOrder(partnerId, dto),
    );
    if (replayed)
      this.log.info('create', 'idempotent retry served from the original order', {
        orderId: value.id,
      });
    return { order: value, replayed };
  }

  /**
   * Returns one order of the partner. A missing order and another partner's order look identical (404).
   *
   * @example await service.getById('partnerA', orderId)
   */
  async getById(partnerId: string, id: string): Promise<Order> {
    const order = await this.repository.findById(partnerId, id);
    if (!order) {
      this.log.debug('getById', 'order not found for partner', { orderId: id });
      throw new AppError(ErrorCode.NOT_FOUND, 'Order not found.');
    }
    return order;
  }

  /**
   * Returns one page of the partner's order history, newest first.
   *
   * @example await service.list('partnerA', { page: 1, limit: 20, type: 'BUY' })
   */
  async list(partnerId: string, query: ListOrdersQueryDto): Promise<OrderListResponse> {
    const from = query.from ? parseRfc3339(query.from) : undefined;
    const to = query.to ? parseRfc3339(query.to) : undefined;
    if (from && to && from > to) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, undefined, [
        { field: 'from', message: 'from must not be later than to' },
      ]);
    }
    const { items, total } = await this.repository.list(
      partnerId,
      { type: query.type, from, to },
      query.page,
      query.limit,
    );
    this.log.debug('list', 'history page served', { page: query.page, limit: query.limit, total });
    return {
      data: items.map(toOrderResponse),
      pagination: buildPagination(query.page, query.limit, total),
    };
  }

  /** The actual creation pipeline: validate, price, split, schedule, store. */
  private async createOrder(partnerId: string, dto: CreateOrderDto): Promise<Order> {
    const createdAt = this.clock.now();
    const normalized = this.splitter.validate(this.toSplitRequest(dto));
    const { prices, warnings: priceWarnings } = await this.priceResolver.resolve(
      normalized.holdings.map((h) => ({ symbol: h.symbol, partnerPrice: h.partnerPrice })),
    );
    const split = this.splitter.split(normalized, prices);
    const schedule = this.calendar.nextExecution(createdAt);

    const order: Order = {
      id: randomUUID(),
      partnerId,
      type: normalized.type,
      status: 'SCHEDULED',
      currency: 'USD',
      requestedAmount: split.totals.allocatedAmount,
      ...(dto.modelPortfolio.id ? { modelPortfolioId: dto.modelPortfolio.id } : {}),
      executeAt: schedule.executeAt,
      executeAtMarketLocal: schedule.executeAtMarketLocal,
      marketTimeZone: schedule.marketTimeZone,
      createdAt,
      quantityDecimalPlaces: this.splitter.quantityDecimalPlaces,
      lines: split.lines,
      totals: split.totals,
      warnings: [...priceWarnings, ...split.warnings, ...schedule.warnings],
    };
    await this.repository.save(order);
    this.log.info('createOrder', 'order scheduled', {
      orderId: order.id,
      type: order.type,
      holdings: order.lines.length,
      immediate: schedule.immediate,
      warnings: order.warnings.length,
    });
    return order;
  }

  /** Converts the validated DTO (JSON strings or numbers) into exact Decimals for the domain. */
  private toSplitRequest(dto: CreateOrderDto): SplitRequest {
    return {
      type: dto.type,
      amount: parseDecimalInput(dto.amount, 'amount'),
      holdings: dto.modelPortfolio.holdings.map((h, i) => ({
        symbol: h.symbol,
        weight: parseDecimalInput(h.weight, `modelPortfolio.holdings[${i}].weight`),
        ...(h.price !== undefined
          ? { partnerPrice: parseDecimalInput(h.price, `modelPortfolio.holdings[${i}].price`) }
          : {}),
      })),
    };
  }
}
