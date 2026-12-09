import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { runWithRequestContext } from '../logging/request-context';
import { ScopedLogger } from '../logging/scoped-logger';
import './fastify-augmentation';

/** Incoming trace ids must look like this, otherwise a new one is generated (prevents log injection). */
const TRACE_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Chooses the request id: a valid inbound `X-Trace-Id` is reused (so a trace can span several
 * services), otherwise a fresh UUID is generated. Passed to Fastify as `genReqId`.
 *
 * Note: an inbound id can be forged by a client. It is for log correlation only, never for security.
 *
 * @example generateTraceId(req) // 'a1b2c3d4-...' or the caller's valid X-Trace-Id
 */
export function generateTraceId(req: IncomingMessage): string {
  const incoming = req.headers['x-trace-id'];
  return typeof incoming === 'string' && TRACE_ID_PATTERN.test(incoming) ? incoming : randomUUID();
}

/** Picks the log level for an access line: info for success, warn for 4xx, error for 5xx. */
function levelFor(status: number): 'info' | 'warn' | 'error' {
  if (status >= 500) return 'error';
  if (status >= 400) return 'warn';
  return 'info';
}

/**
 * Registers the Fastify lifecycle hooks behind tracing, timing and the access log:
 *  - onRequest   : echo the trace id in the `X-Trace-Id` response header.
 *  - preHandler  : start the per-request logging context (trace id, later partner id).
 *  - onSend      : add `X-Response-Time` (milliseconds).
 *  - onResponse  : write ONE access log line with method, path, status and response time in ms.
 *
 * Hooks run at the outermost layer, so the measured time includes parsing and serialisation,
 * not just the controller.
 *
 * Usage: call once on the Fastify instance before the app starts listening.
 */
export function registerHttpHooks(fastify: FastifyInstance): void {
  const log = new ScopedLogger('HttpAccess');

  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header('x-trace-id', String(request.id));
    done();
  });

  // preHandler runs after the body is parsed, so everything the handler awaits keeps this context.
  fastify.addHook('preHandler', (request, _reply, done) => {
    runWithRequestContext({ traceId: String(request.id) }, done);
  });

  fastify.addHook('onSend', (_request, reply, payload, done) => {
    void reply.header('x-response-time', `${reply.elapsedTime.toFixed(2)}ms`);
    done(null, payload);
  });

  fastify.addHook('onResponse', (request: FastifyRequest, reply, done) => {
    const path = request.url.split('?')[0]; // never log the query string
    const responseTimeMs = Number(reply.elapsedTime.toFixed(2));
    const status = reply.statusCode;
    log[levelFor(status)]('onResponse', `${request.method} ${path} ${status} ${responseTimeMs}ms`, {
      traceId: String(request.id), // onResponse runs outside the request context, so pass it explicitly
      method: request.method,
      path,
      status,
      responseTimeMs,
      errorCode: request.appErrorCode,
      partnerId: request.partnerId,
    });
    done();
  });
}
