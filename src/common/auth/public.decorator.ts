import { SetMetadata } from '@nestjs/common';

/** Metadata key read by the API-key guard. */
export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Marks a route as not requiring an API key (e.g. the health check).
 * Without it, every route is protected by default (secure by default).
 *
 * @example @Public() @Get('health') check() {}
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
