import { DynamicModule, Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ApiKeyGuard } from './common/auth/api-key.guard';
import { CommonModule } from './common/common.module';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter';
import { validationExceptionFactory } from './common/errors/validation-exception.factory';
import { APP_CONFIG, AppConfig } from './config/app-config';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';
import { OrdersModule } from './orders/orders.module';

/**
 * Root module. Built with `AppModule.register(config)` so the validated configuration is supplied
 * from outside (by `main.ts`, or by tests with their own values).
 *
 * Global behaviour is registered here as providers rather than in `main.ts`, so the real app and
 * the test app behave identically:
 *   - ThrottlerGuard : rate limiting (runs first, so unauthenticated floods are limited too)
 *   - ApiKeyGuard    : authentication (secure by default; `@Public()` opts out)
 *   - ValidationPipe : request validation against DTO classes
 *   - ProblemDetailsFilter : uniform error responses
 */
@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(config),
        CommonModule,
        ThrottlerModule.forRootAsync({
          inject: [APP_CONFIG],
          useFactory: (c: AppConfig) => [{ ttl: c.rateLimit.ttlMs, limit: c.rateLimit.limit }],
        }),
        OrdersModule,
        HealthModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: ApiKeyGuard },
        {
          provide: APP_PIPE,
          useValue: new ValidationPipe({
            whitelist: true, // drop unknown properties...
            forbidNonWhitelisted: true, // ...and reject requests that send them
            transform: true, // turn plain JSON into DTO instances (needed for @Type, @Transform)
            forbidUnknownValues: true,
            exceptionFactory: validationExceptionFactory,
          }),
        },
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
      ],
    };
  }
}
