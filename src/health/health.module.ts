import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/** Liveness endpoint. */
@Module({ controllers: [HealthController] })
export class HealthModule {}
