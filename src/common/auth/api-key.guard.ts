import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { APP_CONFIG, AppConfig } from '../../config/app-config';
import { sha256Hex } from '../crypto/hash';
import { AppError } from '../errors/app-error';
import { ErrorCode } from '../errors/error-catalog';
import '../http/fastify-augmentation';
import { getRequestContext } from '../logging/request-context';
import { ScopedLogger } from '../logging/scoped-logger';
import { IS_PUBLIC_KEY } from './public.decorator';

/** Partner id used for every request while authentication is switched off (`AUTH_ENABLED=false`). */
export const ANONYMOUS_PARTNER = 'anonymous';

/**
 * Global guard: every route needs a valid `X-API-Key` unless marked `@Public()`.
 * With `AUTH_ENABLED=false` (the default outside production) no key is checked and all requests
 * run as the single `anonymous` partner, so data scoping still works. Production always enforces it.
 *
 * Security notes:
 *  - Only sha256 hashes of keys are configured, never the raw keys.
 *  - Hashes are compared in constant time and ALL partners are always checked, so response time
 *    does not reveal which key (or how much of it) was right.
 *  - Missing and wrong keys produce the identical 401, so callers cannot probe for valid keys.
 *  - The partner id is attached here and used to scope all data access.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly log = new ScopedLogger('ApiKeyGuard');
  private readonly partners: { partnerId: string; hash: Buffer }[];
  private readonly authEnabled: boolean;

  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.authEnabled = config.authEnabled;
    this.partners = config.apiKeys.map((k) => ({
      partnerId: k.partnerId,
      hash: Buffer.from(k.keyHash, 'hex'),
    }));
  }

  /** Allows the request when the key is valid (sets the partner), otherwise throws a 401. */
  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    if (!this.authEnabled) return this.admit(request, ANONYMOUS_PARTNER); // auth switched off
    const header = request.headers['x-api-key'];
    const key = typeof header === 'string' ? header : undefined; // an array means a repeated header: invalid
    const partnerId = key ? this.findPartner(key) : undefined;

    if (!partnerId) {
      this.log.warn('canActivate', 'request rejected: missing or invalid API key', {
        keyProvided: key !== undefined,
      });
      throw new AppError(ErrorCode.UNAUTHORIZED);
    }
    return this.admit(request, partnerId);
  }

  /** Records who the caller is (for data scoping and logs) and lets the request through. */
  private admit(request: FastifyRequest, partnerId: string): true {
    request.partnerId = partnerId;
    const store = getRequestContext();
    if (store) store.partnerId = partnerId; // from now on every log line carries the partner
    return true;
  }

  /** Returns the partner owning `key`, comparing against every configured hash in constant time. */
  private findPartner(key: string): string | undefined {
    const presented = Buffer.from(sha256Hex(key), 'hex');
    let found: string | undefined;
    for (const partner of this.partners) {
      if (timingSafeEqual(presented, partner.hash)) found = partner.partnerId;
    }
    return found;
  }
}
