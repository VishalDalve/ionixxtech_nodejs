import { Global, Module } from '@nestjs/common';
import { Clock, SystemClock } from './clock/clock';

/**
 * Cross-cutting providers shared by all features. Currently the {@link Clock}.
 * Tests replace the clock with `overrideProvider(Clock)` to freeze time.
 */
@Global()
@Module({
  providers: [{ provide: Clock, useClass: SystemClock }],
  exports: [Clock],
})
export class CommonModule {}
