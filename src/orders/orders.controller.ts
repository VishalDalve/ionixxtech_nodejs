import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { Partner } from '../common/auth/partner.decorator';
import { CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders.query.dto';
import { OrderListResponse, OrderResponse, toOrderResponse } from './dto/order.response';
import { OrdersService } from './orders.service';

/**
 * HTTP layer for orders: `/v1/orders`.
 *
 * A controller only translates HTTP to service calls and back (routing, headers, status codes).
 * It contains no business logic. Validation is automatic: the global ValidationPipe checks `@Body()`
 * and `@Query()` against the DTO classes before these methods run.
 */
@ApiTags('orders')
@Controller({ path: 'orders', version: '1' })
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** `POST /v1/orders`: split an amount across a model portfolio and schedule the order. */
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Split an amount across a model portfolio and schedule the order' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Makes retries safe: same key + same body returns the original order.',
  })
  @ApiResponse({ status: 201, description: 'Order scheduled. `Location` points to the new order.' })
  @ApiResponse({ status: 400, description: 'Malformed or invalid request.' })
  @ApiResponse({ status: 409, description: 'Idempotency-Key reused with a different body.' })
  @ApiResponse({
    status: 422,
    description: 'Business rule violated (e.g. weights do not sum to 100).',
  })
  async create(
    @Partner() partnerId: string,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<OrderResponse> {
    const { order, replayed } = await this.orders.create(partnerId, dto, idempotencyKey);
    void reply.header('location', `/v1/orders/${order.id}`);
    if (replayed) void reply.header('idempotent-replayed', 'true');
    return toOrderResponse(order);
  }

  /** `GET /v1/orders`: the caller's order history, newest first, paginated. */
  @Get()
  @ApiOperation({ summary: 'List historic orders (newest first, paginated)' })
  list(
    @Partner() partnerId: string,
    @Query() query: ListOrdersQueryDto,
  ): Promise<OrderListResponse> {
    return this.orders.list(partnerId, query);
  }

  /** `GET /v1/orders/:id`: one order of the caller. */
  @Get(':id')
  @ApiOperation({ summary: 'Get one order' })
  @ApiResponse({ status: 404, description: 'No such order for this partner.' })
  async getById(@Partner() partnerId: string, @Param('id') id: string): Promise<OrderResponse> {
    return toOrderResponse(await this.orders.getById(partnerId, id));
  }
}
