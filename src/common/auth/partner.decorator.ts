import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import '../http/fastify-augmentation';

/**
 * Parameter decorator that injects the authenticated partner's id into a controller method.
 *
 * Why: controllers stay free of request plumbing, and the id can only come from the guard (it is
 * never read from the request body or query, so a client cannot claim another identity).
 *
 * @example list(@Partner() partnerId: string) { ... }
 */
export const Partner = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const request = context.switchToHttp().getRequest<FastifyRequest>();
  return request.partnerId as string;
});
