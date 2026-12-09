import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/auth/public.decorator';
import { Clock } from '../common/clock/clock';

/** Liveness response. */
export interface HealthResponse {
  status: 'ok';
  uptimeSeconds: number;
  time: string;
}

/**
 * `GET /health`: lets load balancers and operators check the process is up.
 * `@Public()` skips the API key and `@SkipThrottle()` skips rate limiting, so probes never fail
 * because of either. `VERSION_NEUTRAL` keeps the path at `/health` instead of `/v1/health`.
 */
@ApiTags('health')
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly clock: Clock) {}

  @Public()
  @SkipThrottle()
  @Get()
  check(): HealthResponse {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      time: this.clock.now().toISOString(),
    };
  }
}
