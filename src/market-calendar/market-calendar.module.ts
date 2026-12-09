import { Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { NYSE_CALENDAR } from './calendar-data';
import { MarketCalendar } from './market-calendar';

/**
 * Provides the {@link MarketCalendar}, built from configuration (zone and hours) and the static
 * NYSE exception data. A factory provider is used because the class takes plain values, not
 * injectable services, which keeps it trivial to construct in unit tests.
 */
@Module({
  providers: [
    {
      provide: MarketCalendar,
      useFactory: (config: AppConfig) => new MarketCalendar(config.market, NYSE_CALENDAR),
      inject: [APP_CONFIG],
    },
  ],
  exports: [MarketCalendar],
})
export class MarketCalendarModule {}
