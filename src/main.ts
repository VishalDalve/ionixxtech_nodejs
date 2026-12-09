import { NestFactory } from '@nestjs/core';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import * as dotenv from 'dotenv';
import { AppModule } from './app.module';
import { buildFastifyAdapter, configureApp } from './app.setup';
import { NestLoggerAdapter } from './common/logging/nest-logger.adapter';
import { ScopedLogger, configureLogger } from './common/logging/scoped-logger';
import { Clock, SystemClock } from './common/clock/clock';
import { NYSE_CALENDAR } from './market-calendar/calendar-data';
import { MarketCalendar } from './market-calendar/market-calendar';
import { AppConfig, ConfigError, loadConfig } from './config/app-config';

/** Logs warnings an operator should see at startup (dev API key active, calendar about to expire). */
function logStartupWarnings(config: AppConfig, clock: Clock): void {
  const log = new ScopedLogger('Bootstrap');
  if (!config.authEnabled) {
    log.warn(
      'logStartupWarnings',
      'authentication is DISABLED (AUTH_ENABLED=false): every request runs as the "anonymous" partner',
    );
  }
  if (config.usingDevApiKey) {
    log.warn(
      'logStartupWarnings',
      'no API_KEYS configured: the built-in DEV key "demo-key" is active (never use in production)',
    );
  }
  const coverage = new MarketCalendar(config.market, NYSE_CALENDAR).checkCoverage(clock.now());
  if (coverage.daysRemaining < 0) {
    log.warn(
      'logStartupWarnings',
      'market holiday calendar has EXPIRED: only weekends are excluded now',
      { validThrough: coverage.validThrough },
    );
  } else if (coverage.daysRemaining <= 30) {
    log.warn('logStartupWarnings', 'market holiday calendar expires soon, extend it', {
      ...coverage,
    });
  }
}

/**
 * Application entry point: load config, configure logging, build the app, start listening.
 * Configuration errors are reported all at once and stop the process with a non-zero exit code.
 */
async function bootstrap(): Promise<void> {
  dotenv.config({ quiet: true }); // load .env if present (real environment variables win)

  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (err) {
    process.stderr.write(`${err instanceof ConfigError ? err.message : String(err)}\n`);
    process.exit(1);
  }

  configureLogger({ level: config.log.level, pretty: config.log.pretty });
  const log = new ScopedLogger('Bootstrap');

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    buildFastifyAdapter(config),
    {
      bufferLogs: true,
    },
  );
  app.useLogger(new NestLoggerAdapter());
  await configureApp(app, config);
  app.enableShutdownHooks(); // finish in-flight requests on SIGTERM/SIGINT

  await app.listen(config.port, config.host);
  log.info('bootstrap', 'server listening', {
    port: config.port,
    env: config.nodeEnv,
    docs: config.swaggerEnabled ? `/docs` : 'disabled',
  });
  logStartupWarnings(config, new SystemClock());
}

void bootstrap().catch((err: unknown) => {
  new ScopedLogger('Bootstrap').error('bootstrap', 'failed to start', undefined, err);
  process.exit(1);
});
