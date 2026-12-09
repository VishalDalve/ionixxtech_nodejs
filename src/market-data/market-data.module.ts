import { Module } from '@nestjs/common';
import { Clock } from '../common/clock/clock';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { PriceResolver } from './price-resolver';
import { ProviderRouter, RoutedProvider } from './provider-router';
import { StaticPriceProvider } from './providers/static-price.provider';

/**
 * Wires the price-source layer from configuration: the enabled providers (with their weights),
 * the router that picks between them, and the resolver the orders feature calls.
 *
 * This is the only place that knows which provider classes exist. To add a real vendor, write a
 * new `PriceProvider` and construct it here.
 */
@Module({
  providers: [
    {
      provide: ProviderRouter,
      useFactory: (config: AppConfig, clock: Clock) => {
        const entries: RoutedProvider[] = config.pricing.providers
          .filter((p) => p.enabled)
          .map((p) => ({
            provider: new StaticPriceProvider(p.name, config.order.fixedPrice, p.prices, clock),
            weight: p.weight,
            timeoutMs: p.timeoutMs,
          }));
        return new ProviderRouter(entries);
      },
      inject: [APP_CONFIG, Clock],
    },
    {
      provide: PriceResolver,
      useFactory: (config: AppConfig, router: ProviderRouter, clock: Clock) =>
        new PriceResolver(
          router,
          { fixedPrice: config.order.fixedPrice, fallbackPolicy: config.pricing.fallbackPolicy },
          clock,
        ),
      inject: [APP_CONFIG, ProviderRouter, Clock],
    },
  ],
  exports: [PriceResolver],
})
export class MarketDataModule {}
