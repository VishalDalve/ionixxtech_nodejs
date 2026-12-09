import helmet from '@fastify/helmet';
import { VersioningType } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { AppConfig } from './config/app-config';
import { generateTraceId, registerHttpHooks } from './common/http/http-hooks';

/**
 * Builds the Fastify HTTP adapter with our transport-level settings.
 *  - `logger: false`      : Fastify's own logger is off; our structured logger does all logging.
 *  - `genReqId`           : trace id for every request (reuses a valid inbound X-Trace-Id).
 *  - `bodyLimit`          : rejects oversized bodies with 413 before they are parsed.
 *  - `trustProxy`         : only trust X-Forwarded-For when explicitly running behind a proxy.
 *
 * @example new FastifyAdapter(buildFastifyOptions(config))
 */
export function buildFastifyAdapter(config: AppConfig): FastifyAdapter {
  return new FastifyAdapter({
    logger: false,
    requestIdHeader: false,
    genReqId: generateTraceId,
    bodyLimit: config.bodyLimitBytes,
    trustProxy: config.trustProxy,
  });
}

/**
 * Applies everything that must be configured on the app instance before it starts:
 * URI versioning (`/v1/...`), request hooks (trace id, timing, access log), security headers and
 * the Swagger docs. Used by `main.ts` and by the end-to-end tests, so both run the same app.
 *
 * @example await configureApp(app, config)
 */
export async function configureApp(app: NestFastifyApplication, config: AppConfig): Promise<void> {
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  registerHttpHooks(app.getHttpAdapter().getInstance());

  // Helmet adds security headers. Swagger UI needs inline scripts/styles, so the CSP is relaxed
  // only when the docs are enabled (never in production by default).
  await app.register(helmet, {
    contentSecurityPolicy: config.swaggerEnabled
      ? {
          directives: {
            'script-src': ["'self'", "'unsafe-inline'"],
            'style-src': ["'self'", "'unsafe-inline'"],
            'img-src': ["'self'", 'data:'],
          },
        }
      : undefined,
  });

  if (config.swaggerEnabled) {
    const builder = new DocumentBuilder()
      .setTitle('Robo-Advisor Order Splitter')
      .setDescription(
        'Splits an amount across a model portfolio and returns amounts, share quantities and execution time.',
      )
      .setVersion('1.0');
    if (config.authEnabled) {
      // Shows the "Authorize" button and applies the key to every operation.
      builder.addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key');
      builder.addSecurityRequirements('api-key');
    }
    const document = SwaggerModule.createDocument(app, builder.build());
    SwaggerModule.setup('docs', app, document);
  }
}
