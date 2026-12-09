import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import '../http/fastify-augmentation';
import { ScopedLogger } from '../logging/scoped-logger';
import { AppError, FieldError } from './app-error';
import { ERROR_CATALOG, ErrorCode, codeForStatus } from './error-catalog';

/** RFC 9457 problem details, plus our `code`, `traceId` and optional `errors[]`. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  detail: string;
  instance: string;
  traceId: string;
  errors?: FieldError[];
}

/** The decision made for one failure, before it is written to the response. */
interface ResolvedProblem {
  status: number;
  code: ErrorCode;
  detail: string;
  errors?: FieldError[];
}

/**
 * The single place where EVERY failure becomes an HTTP response.
 *
 * `@Catch()` with no argument means "catch everything": our AppErrors, Nest's HttpExceptions
 * (401/404/429), Fastify parse errors (413/415, bad JSON) and unexpected crashes. All of them leave
 * as the same RFC 9457 `application/problem+json` body with a stable `code`.
 *
 * Message policy: for 4xx the message from our own code is used, else the catalog default.
 * For 5xx the client ALWAYS gets the generic message; the real error and stack go to the logs only.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly log = new ScopedLogger('ProblemDetailsFilter');

  /** Entry point called by Nest for every unhandled exception. */
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const traceId = String(request.id);
    const problem = this.resolve(exception);

    if (problem.status >= 500) {
      this.log.error(
        'catch',
        'request failed with a server error',
        { traceId, code: problem.code },
        exception,
      );
    }
    request.appErrorCode = problem.code; // read by the access log

    const body: ProblemDetails = {
      type: 'about:blank',
      title: ERROR_CATALOG[problem.code].title,
      status: problem.status,
      code: problem.code,
      detail: problem.detail,
      instance: request.url.split('?')[0],
      traceId,
      ...(problem.errors?.length ? { errors: problem.errors } : {}),
    };
    void reply
      .status(problem.status)
      .header('content-type', 'application/problem+json; charset=utf-8')
      .send(body);
  }

  /** Decides status, code and client-safe message for any thrown value. */
  private resolve(exception: unknown): ResolvedProblem {
    if (exception instanceof AppError) {
      // Our own errors are authored to be client-safe, except on 5xx where we still stay generic.
      const generic = exception.status >= 500;
      return {
        status: exception.status,
        code: exception.code,
        detail: generic ? ERROR_CATALOG[exception.code].message : exception.message,
        errors: generic ? undefined : exception.errors,
      };
    }
    if (exception instanceof HttpException) {
      // Framework errors (guards, router, Fastify body parsing). Use the catalog default text.
      const status = exception.getStatus();
      const code = codeForStatus(status);
      return { status, code, detail: ERROR_CATALOG[code].message };
    }
    return {
      status: 500,
      code: ErrorCode.INTERNAL_ERROR,
      detail: ERROR_CATALOG[ErrorCode.INTERNAL_ERROR].message,
    };
  }
}
