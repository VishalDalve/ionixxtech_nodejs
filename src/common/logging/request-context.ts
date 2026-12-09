import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request facts that every log line should carry. */
export interface RequestContext {
  /** Correlation id for this request (also returned as the `X-Trace-Id` header). */
  traceId: string;
  /** Set by the auth guard once the caller is identified. */
  partnerId?: string;
}

/**
 * Node's AsyncLocalStorage keeps a value alive across every `await` of one request.
 * Why: services can log with the right trace id without it being passed through every function
 * signature.
 */
const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Runs `fn` with `context` visible to everything it calls (including async continuations).
 *
 * @example runWithRequestContext({ traceId: 'abc' }, () => handle())
 */
export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** Returns the current request's context, or undefined outside a request (e.g. at startup). */
export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}
