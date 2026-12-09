import { INestApplication } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { buildFastifyAdapter, configureApp } from '../../src/app.setup';
import { Clock } from '../../src/common/clock/clock';
import { FixedClock } from '../../src/common/clock/fixed-clock';
import { sha256Hex } from '../../src/common/crypto/hash';
import { AppConfig, loadConfig } from '../../src/config/app-config';

/** Two test partners. Raw keys are used in requests; only their hashes reach the app. */
export const KEY_A = 'test-key-partner-a';
export const KEY_B = 'test-key-partner-b';
const API_KEYS = `partnerA:${sha256Hex(KEY_A)},partnerB:${sha256Hex(KEY_B)}`;

/** Saturday 2026-12-12 10:15 UTC: the market is closed, so orders run Monday 09:30 New York. */
export const SATURDAY = '2026-12-12T10:15:00Z';

export interface TestApp {
  app: NestFastifyApplication;
  clock: FixedClock;
  config: AppConfig;
}

/**
 * Boots the REAL application (same modules, guards, pipes, filter, hooks as production) with a
 * frozen clock and authentication ON (two test API keys). Pass `AUTH_ENABLED: 'false'` to test without it. Extra environment values and provider overrides can be passed.
 *
 * @example const { app, clock } = await createTestApp({ RATE_LIMIT_MAX: '3' });
 */
export async function createTestApp(
  env: NodeJS.ProcessEnv = {},
  overrides: { provider: unknown; useValue: unknown }[] = [],
): Promise<TestApp> {
  const config = loadConfig({
    NODE_ENV: 'test',
    AUTH_ENABLED: 'true',
    API_KEYS,
    SWAGGER_ENABLED: 'false',
    ...env,
  });
  const clock = new FixedClock(SATURDAY);

  let builder = Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Clock)
    .useValue(clock);
  for (const { provider, useValue } of overrides) {
    builder = builder.overrideProvider(provider as never).useValue(useValue);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(buildFastifyAdapter(config));
  await configureApp(app, config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, clock, config };
}

/** A valid request body for the example in the brief (USD 100, AAPL 60% / TSLA 40%). */
export function orderBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'BUY',
    amount: '100.00',
    currency: 'USD',
    modelPortfolio: {
      id: 'growth-60-40',
      holdings: [
        { symbol: 'AAPL', weight: '60' },
        { symbol: 'TSLA', weight: '40' },
      ],
    },
    ...overrides,
  };
}

export async function closeApp(app: INestApplication | undefined): Promise<void> {
  await app?.close();
}
