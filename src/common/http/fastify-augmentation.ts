import 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the API-key guard once the caller is identified. */
    partnerId?: string;
    /** Set by the exception filter so the access log can include the error code. */
    appErrorCode?: string;
  }
}
