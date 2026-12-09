import { Module } from '@nestjs/common';
import { Clock } from '../common/clock/clock';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { MarketCalendarModule } from '../market-calendar/market-calendar.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { OrderSplitter } from '../splitting/order-splitter';
import { IdempotencyStore } from './idempotency/idempotency.store';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { InMemoryOrdersRepository } from './repository/in-memory-orders.repository';
import { OrdersRepository } from './repository/orders.repository';

/**
 * The orders feature. This module is where abstractions meet implementations:
 * `OrdersRepository` (the contract) is bound to the in-memory implementation.
 * Swapping to PostgreSQL later means changing ONE provider here.
 */
@Module({
  imports: [MarketCalendarModule, MarketDataModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    {
      provide: OrdersRepository,
      useFactory: (config: AppConfig) =>
        new InMemoryOrdersRepository(config.storage.maxStoredOrders),
      inject: [APP_CONFIG],
    },
    {
      provide: OrderSplitter,
      useFactory: (config: AppConfig) => new OrderSplitter(config.order),
      inject: [APP_CONFIG],
    },
    {
      provide: IdempotencyStore,
      useFactory: (config: AppConfig, clock: Clock) =>
        new IdempotencyStore(
          config.storage.idempotencyTtlMs,
          config.storage.maxStoredOrders,
          clock,
        ),
      inject: [APP_CONFIG, Clock],
    },
  ],
})
export class OrdersModule {}
