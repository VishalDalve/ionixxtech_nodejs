import { DynamicModule, Global, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from './app-config';

/**
 * Makes the validated configuration injectable everywhere via `@Inject(APP_CONFIG)`.
 *
 * `@Global()` means feature modules do not need to import it. The config is built once at startup
 * (see `loadConfig`) and passed in, so tests can supply their own values.
 */
@Global()
@Module({})
export class AppConfigModule {
  /** @example AppConfigModule.forRoot(loadConfig()) */
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppConfigModule,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}
