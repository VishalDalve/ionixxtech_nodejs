import { LoggerService } from '@nestjs/common';
import { ScopedLogger } from './scoped-logger';

/**
 * Routes NestJS's own framework logs (startup, route mapping, bootstrap errors) through our
 * structured logger, so there is exactly one log format and one place to configure it.
 *
 * Usage: `app.useLogger(new NestLoggerAdapter())`.
 * Framework chatter ("Mapped route ...") is logged at debug level to keep production output quiet.
 */
export class NestLoggerAdapter implements LoggerService {
  /** Normal framework message. The last argument Nest passes is the context (class name). */
  log(message: unknown, ...optionalParams: unknown[]): void {
    this.logger(optionalParams).debug('framework', String(message));
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    const stack = typeof optionalParams[0] === 'string' ? optionalParams[0] : undefined;
    this.logger(optionalParams).error('framework', String(message), stack ? { stack } : undefined);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.logger(optionalParams).warn('framework', String(message));
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.logger(optionalParams).debug('framework', String(message));
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.logger(optionalParams).debug('framework', String(message));
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.logger(optionalParams).error('framework', String(message));
  }

  /** Builds a logger named after the Nest context (last string parameter), e.g. `RoutesResolver`. */
  private logger(params: unknown[]): ScopedLogger {
    const last = params[params.length - 1];
    return new ScopedLogger(typeof last === 'string' ? last : 'Nest');
  }
}
