import pino, { DestinationStream, Logger } from 'pino';
import pretty from 'pino-pretty';
import { getRequestContext } from './request-context';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'silent';

/** Options for {@link configureLogger}. */
export interface LoggerOptions {
  level: LogLevel;
  /** Human-readable colored output for local development. JSON otherwise. */
  pretty: boolean;
  /** Custom output stream, used by tests to capture log lines. */
  destination?: DestinationStream;
}

/** Keys whose values must never be logged, whatever they are named in a payload. */
const SENSITIVE_KEY = /(api-?key|authorization|cookie|token|secret|password)/i;

/** Builds the process-wide pino logger. Redaction is configured here, centrally. */
function buildRootLogger(options: LoggerOptions): Logger {
  const config: pino.LoggerOptions = {
    level: options.level,
    base: { service: 'order-splitter' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    // Safety net for credentials that might reach a log call as headers.
    redact: {
      paths: [
        'authorization',
        'cookie',
        'apiKey',
        'headers.authorization',
        'headers.cookie',
        'headers["x-api-key"]',
      ],
      censor: '[REDACTED]',
    },
  };
  if (options.destination) return pino(config, options.destination);
  if (options.pretty) {
    const stream = pretty({
      colorize: true,
      translateTime: 'SYS:HH:MM:ss.l',
      ignore: 'pid,hostname,service',
      messageFormat: '[{source}] {msg}',
    });
    return pino(config, stream);
  }
  return pino(config);
}

// Silent under Jest (NODE_ENV=test) so test output stays readable. `configureLogger` overrides this.
let rootLogger: Logger = buildRootLogger({
  level: process.env.NODE_ENV === 'test' ? 'silent' : 'info',
  pretty: false,
});

/**
 * (Re)configures the shared logger. Call once at startup, after configuration is loaded.
 *
 * @example configureLogger({ level: 'info', pretty: false })
 */
export function configureLogger(options: LoggerOptions): void {
  rootLogger = buildRootLogger(options);
}

/**
 * Replaces values of sensitive-looking keys with `[REDACTED]` (recursively, shallow depth limit).
 * Defense in depth on top of pino's own redaction: even a careless `logger.info({ apiKey })` is safe.
 *
 * @example redactSensitive({ apiKey: 'k', ok: 1 }) // { apiKey: '[REDACTED]', ok: 1 }
 */
export function redactSensitive(data: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (SENSITIVE_KEY.test(key)) {
      out[key] = '[REDACTED]';
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value) && depth < 4) {
      out[key] = redactSensitive(value as Record<string, unknown>, depth + 1);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Logger bound to one feature (usually a class). Every call also names the FUNCTION it is called
 * from, producing a `source` field such as `OrdersService.create`, so any log line can be traced
 * back to the code that wrote it. The request's `traceId` and `partnerId` are added automatically.
 *
 * @example
 * private readonly log = new ScopedLogger('OrdersService');
 * this.log.info('create', 'order created', { orderId });
 */
export class ScopedLogger {
  constructor(private readonly feature: string) {}

  /** Fine-grained diagnostics, normally off in production. */
  debug(fn: string, message: string, data?: Record<string, unknown>): void {
    this.write('debug', fn, message, data);
  }

  /** Normal business events (order created, server started). */
  info(fn: string, message: string, data?: Record<string, unknown>): void {
    this.write('info', fn, message, data);
  }

  /** Something unexpected that the system handled (provider failed, fallback used). */
  warn(fn: string, message: string, data?: Record<string, unknown>): void {
    this.write('warn', fn, message, data);
  }

  /** A failure that needs attention. Pass the caught error so the stack trace is logged. */
  error(fn: string, message: string, data?: Record<string, unknown>, err?: unknown): void {
    this.write('error', fn, message, data, err);
  }

  /** Builds the final log record and hands it to pino. */
  private write(
    level: 'debug' | 'info' | 'warn' | 'error',
    fn: string,
    message: string,
    data?: Record<string, unknown>,
    err?: unknown,
  ): void {
    const context = getRequestContext();
    const record: Record<string, unknown> = {
      source: `${this.feature}.${fn}`,
      traceId: context?.traceId,
      partnerId: context?.partnerId,
      ...(data ? redactSensitive(data) : {}),
    };
    if (err !== undefined) {
      // pino serializes the `err` key (message, type, stack) by itself; wrap non-Error throws.
      record.err = err instanceof Error ? err : new Error(String(err));
    }
    rootLogger[level](record, message);
  }
}
