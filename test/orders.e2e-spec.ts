import request from 'supertest';
import { configureLogger } from '../src/common/logging/scoped-logger';
import { OrdersRepository } from '../src/orders/repository/orders.repository';
import { KEY_A, KEY_B, TestApp, closeApp, createTestApp, orderBody } from './support/test-app';

/** Shortcut: POST /v1/orders as partner A. */
const post = (t: TestApp, body: unknown, key: string | null = KEY_A) => {
  const req = request(t.app.getHttpServer())
    .post('/v1/orders')
    .send(body as object);
  return key ? req.set('X-API-Key', key) : req;
};
const get = (t: TestApp, path: string, key: string | null = KEY_A) => {
  const req = request(t.app.getHttpServer()).get(path);
  return key ? req.set('X-API-Key', key) : req;
};

describe('Orders API (end to end)', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => closeApp(t.app));

  describe('POST /v1/orders: the example from the brief', () => {
    it('returns 201 with $60 / $40 and 0.6 / 0.4 shares, executing Monday 09:30 New York', async () => {
      const res = await post(t, orderBody());

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        type: 'BUY',
        status: 'SCHEDULED',
        currency: 'USD',
        requestedAmount: '100.00',
        executeAt: '2026-12-14T14:30:00.000Z', // request arrived on a Saturday
        executeAtMarketLocal: '2026-12-14T09:30:00.000-05:00',
        marketTimeZone: 'America/New_York',
        createdAt: '2026-12-12T10:15:00.000Z',
        quantityDecimalPlaces: 3,
        modelPortfolioId: 'growth-60-40',
        totals: { allocatedAmount: '100.00', estimatedNotional: '100.00', variance: '0.00' },
        warnings: [],
      });
      expect(
        res.body.lines.map(
          (l: { symbol: string; amount: string; quantity: string; price: string }) => [
            l.symbol,
            l.amount,
            l.quantity,
            l.price,
          ],
        ),
      ).toEqual([
        ['AAPL', '60.00', '0.600', '100'],
        ['TSLA', '40.00', '0.400', '100'],
      ]);
      expect(res.body.partnerId).toBeUndefined(); // internal field is never exposed
    });

    it('sets Location, X-Trace-Id and X-Response-Time headers', async () => {
      const res = await post(t, orderBody());
      expect(res.headers.location).toBe(`/v1/orders/${res.body.id}`);
      expect(res.headers['x-trace-id']).toMatch(/^[0-9a-f-]{36}$/);
      expect(res.headers['x-response-time']).toMatch(/^\d+(\.\d+)?ms$/);
    });

    it('executes immediately when the market is open (Monday 11:00 New York)', async () => {
      t.clock.set('2026-12-14T16:00:00Z');
      const res = await post(t, orderBody());
      expect(res.body.executeAt).toBe('2026-12-14T16:00:00.000Z');
    });

    it('a partner price overrides the default, and BUY rounds the quantity up', async () => {
      const body = orderBody({
        modelPortfolio: {
          holdings: [
            { symbol: 'AAPL', weight: '60' },
            { symbol: 'TSLA', weight: '40', price: '250.10' },
          ],
        },
      });
      const res = await post(t, body);
      const tsla = res.body.lines[1];
      expect([tsla.price, tsla.priceSource, tsla.quantity]).toEqual([
        '250.1',
        'PARTNER_PROVIDED',
        '0.160',
      ]);
      expect(res.body.totals.variance).toBe('0.016');
    });

    it('SELL rounds the quantity down', async () => {
      const body = orderBody({
        type: 'SELL',
        modelPortfolio: { holdings: [{ symbol: 'TSLA', weight: '100', price: '250.10' }] },
        amount: 40,
      });
      const res = await post(t, body);
      expect(res.status).toBe(201);
      expect(res.body.lines[0].quantity).toBe('0.159');
    });

    it('splits the awkward case exactly: lines add up to the requested amount', async () => {
      const body = orderBody({
        amount: '100.01',
        modelPortfolio: {
          holdings: [
            { symbol: 'A', weight: '33.33' },
            { symbol: 'B', weight: '33.33' },
            { symbol: 'C', weight: '33.34' },
          ],
        },
      });
      const res = await post(t, body);
      expect(res.body.totals.allocatedAmount).toBe('100.01');
    });

    it('normalises lower-case symbols and accepts numbers as input', async () => {
      const res = await post(
        t,
        orderBody({
          amount: 100,
          modelPortfolio: { holdings: [{ symbol: 'brk.b', weight: 100 }] },
        }),
      );
      expect(res.status).toBe(201);
      expect(res.body.lines[0].symbol).toBe('BRK.B');
    });
  });

  describe('error responses are uniform (RFC 9457 problem+json with a stable code)', () => {
    const expectProblem = (res: request.Response, status: number, code: string) => {
      expect(res.status).toBe(status);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ type: 'about:blank', status, code });
      expect(res.body.traceId).toBe(res.headers['x-trace-id']);
      expect(typeof res.body.title).toBe('string');
      expect(typeof res.body.detail).toBe('string');
    };

    it('401 UNAUTHORIZED without an API key, and with a wrong one (identical responses)', async () => {
      const missing = await post(t, orderBody(), null);
      const wrong = await post(t, orderBody(), 'not-a-real-key');
      expectProblem(missing, 401, 'UNAUTHORIZED');
      expectProblem(wrong, 401, 'UNAUTHORIZED');
      expect(missing.body.detail).toBe(wrong.body.detail);
    });

    it('400 VALIDATION_FAILED lists every field problem without echoing the values', async () => {
      const res = await post(t, {
        type: 'HOLD',
        amount: 'abc-secret',
        currency: 'EUR',
        extra: 1,
        modelPortfolio: { holdings: [{ symbol: 'aapl!', weight: '1e3' }] },
      });
      expectProblem(res, 400, 'VALIDATION_FAILED');
      const fields = res.body.errors.map((e: { field: string }) => e.field);
      expect(fields).toEqual(
        expect.arrayContaining([
          'type',
          'amount',
          'currency',
          'extra',
          'modelPortfolio.holdings[0].symbol',
          'modelPortfolio.holdings[0].weight',
        ]),
      );
      expect(JSON.stringify(res.body)).not.toContain('abc-secret');
    });

    it('400 for a missing body and for malformed JSON', async () => {
      expectProblem(
        await request(t.app.getHttpServer()).post('/v1/orders').set('X-API-Key', KEY_A),
        400,
        'VALIDATION_FAILED',
      );
      const bad = await request(t.app.getHttpServer())
        .post('/v1/orders')
        .set('X-API-Key', KEY_A)
        .set('Content-Type', 'application/json')
        .send('{bad');
      expectProblem(bad, 400, 'MALFORMED_REQUEST');
    });

    it('415 for a content type with no parser (e.g. XML)', async () => {
      const res = await request(t.app.getHttpServer())
        .post('/v1/orders')
        .set('X-API-Key', KEY_A)
        .set('Content-Type', 'application/xml')
        .send('<order/>');
      expectProblem(res, 415, 'UNSUPPORTED_MEDIA_TYPE');
    });

    it('422 WEIGHTS_NOT_100 names the actual sum', async () => {
      const res = await post(
        t,
        orderBody({
          modelPortfolio: {
            holdings: [
              { symbol: 'A', weight: '60' },
              { symbol: 'B', weight: '39' },
            ],
          },
        }),
      );
      expectProblem(res, 422, 'WEIGHTS_NOT_100');
      expect(res.body.detail).toContain('99');
    });

    it('422 AMOUNT_PRECISION_EXCEEDED for 100.88776', async () => {
      expectProblem(
        await post(t, orderBody({ amount: '100.88776' })),
        422,
        'AMOUNT_PRECISION_EXCEEDED',
      );
    });

    it.each([
      [
        'DUPLICATE_SYMBOL',
        {
          holdings: [
            { symbol: 'A', weight: '50' },
            { symbol: 'a', weight: '50' },
          ],
        },
      ],
      [
        'INVALID_WEIGHT',
        {
          holdings: [
            { symbol: 'A', weight: '0' },
            { symbol: 'B', weight: '100' },
          ],
        },
      ],
      ['INVALID_PRICE', { holdings: [{ symbol: 'A', weight: '100', price: '0' }] }],
    ])('422 %s', async (code, modelPortfolio) => {
      expectProblem(await post(t, orderBody({ modelPortfolio })), 422, code);
    });

    it('422 AMOUNT_OUT_OF_RANGE below the minimum order amount', async () => {
      expectProblem(await post(t, orderBody({ amount: '0.50' })), 422, 'AMOUNT_OUT_OF_RANGE');
    });

    it('404 NOT_FOUND for an unknown route', async () => {
      expectProblem(await get(t, '/v1/nothing-here'), 404, 'NOT_FOUND');
    });

    it('413 PAYLOAD_TOO_LARGE when the body exceeds the limit', async () => {
      const small = await createTestApp({ BODY_LIMIT_BYTES: '1024' });
      try {
        const res = await post(small, orderBody({ padding: 'x'.repeat(2048) }));
        expectProblem(res, 413, 'PAYLOAD_TOO_LARGE');
      } finally {
        await closeApp(small.app);
      }
    });

    it('429 TOO_MANY_REQUESTS after the rate limit, with Retry-After', async () => {
      const limited = await createTestApp({ RATE_LIMIT_MAX: '3' });
      try {
        for (let i = 0; i < 3; i += 1) expect((await get(limited, '/v1/orders')).status).toBe(200);
        const res = await get(limited, '/v1/orders');
        expectProblem(res, 429, 'TOO_MANY_REQUESTS');
        expect(res.headers['retry-after']).toBeDefined();
      } finally {
        await closeApp(limited.app);
      }
    });

    it('500 INTERNAL_ERROR hides the real cause from the client', async () => {
      const broken = await createTestApp({}, [
        {
          provider: OrdersRepository,
          useValue: {
            save: async () => {
              throw new Error('db password=hunter2 at 10.0.0.5');
            },
            findById: async () => undefined,
            list: async () => ({ items: [], total: 0 }),
          },
        },
      ]);
      try {
        const res = await post(broken, orderBody());
        expectProblem(res, 500, 'INTERNAL_ERROR');
        expect(JSON.stringify(res.body)).not.toMatch(/hunter2|10\.0\.0\.5|password|stack/i);
      } finally {
        await closeApp(broken.app);
      }
    });

    it('503 PRICE_UNAVAILABLE when no price source answers and the policy is fail', async () => {
      const strict = await createTestApp({ PRICE_FALLBACK_POLICY: 'fail', PRICE_PROVIDERS: '[]' });
      try {
        expectProblem(await post(strict, orderBody()), 503, 'PRICE_UNAVAILABLE');
      } finally {
        await closeApp(strict.app);
      }
    });
  });

  describe('price fallback', () => {
    it('uses the fixed $100 with a warning when no provider is configured (policy fixed)', async () => {
      const bare = await createTestApp({ PRICE_PROVIDERS: '[]' });
      try {
        const res = await post(bare, orderBody());
        expect(res.status).toBe(201);
        expect(res.body.lines[0].priceSource).toBe('FIXED_DEFAULT');
        expect(res.body.warnings.map((w: { code: string }) => w.code)).toEqual([
          'PRICE_SOURCE_FALLBACK',
          'PRICE_SOURCE_FALLBACK',
        ]);
      } finally {
        await closeApp(bare.app);
      }
    });

    it('splits orders exactly 50/50 between the two default providers', async () => {
      const sources: string[] = [];
      for (let i = 0; i < 10; i += 1)
        sources.push((await post(t, orderBody())).body.lines[0].priceSource);
      expect(sources.filter((s) => s === 'static-a')).toHaveLength(5);
      expect(sources.filter((s) => s === 'static-b')).toHaveLength(5);
    });
  });

  describe('configurable quantity decimals', () => {
    it('7 decimals instead of 3 with only an environment change', async () => {
      const precise = await createTestApp({ QUANTITY_DECIMAL_PLACES: '7' });
      try {
        const res = await post(
          precise,
          orderBody({
            modelPortfolio: { holdings: [{ symbol: 'TSLA', weight: '100', price: '3' }] },
          }),
        );
        expect(res.body.quantityDecimalPlaces).toBe(7);
        expect(res.body.lines[0].quantity).toBe('33.3333334');
      } finally {
        await closeApp(precise.app);
      }
    });
  });

  describe('idempotency', () => {
    const KEY = 'order-attempt-0001';

    it('replays the original order for the same Idempotency-Key and body', async () => {
      const first = await post(t, orderBody()).set('Idempotency-Key', KEY);
      const second = await post(t, orderBody()).set('Idempotency-Key', KEY);
      expect(second.status).toBe(201);
      expect(second.body.id).toBe(first.body.id);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      expect((await get(t, '/v1/orders')).body.pagination.total).toBe(1); // only one order was created
    });

    it('is race-safe: parallel duplicates create ONE order', async () => {
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => post(t, orderBody()).set('Idempotency-Key', KEY)),
      );
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect((await get(t, '/v1/orders')).body.pagination.total).toBe(1);
    });

    it('409 IDEMPOTENCY_CONFLICT when the key is reused with a different body', async () => {
      await post(t, orderBody()).set('Idempotency-Key', KEY);
      const res = await post(t, orderBody({ amount: '200.00' })).set('Idempotency-Key', KEY);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('the same key from another partner is independent', async () => {
      await post(t, orderBody(), KEY_A).set('Idempotency-Key', KEY);
      const res = await post(t, orderBody({ amount: '200.00' }), KEY_B).set('Idempotency-Key', KEY);
      expect(res.status).toBe(201);
    });

    it('400 for a malformed key', async () => {
      const res = await post(t, orderBody()).set('Idempotency-Key', 'has spaces!');
      expect(res.status).toBe(400);
      expect(res.body.errors[0].field).toBe('Idempotency-Key');
    });
  });

  describe('history: GET /v1/orders and GET /v1/orders/:id', () => {
    beforeEach(async () => {
      // Five orders one minute apart: BUY, SELL, BUY, SELL, BUY. Partner B gets one more.
      for (let i = 0; i < 5; i += 1) {
        t.clock.advance(60_000);
        await post(t, orderBody({ type: i % 2 === 0 ? 'BUY' : 'SELL' }));
      }
      await post(t, orderBody(), KEY_B);
    });

    it("returns the partner's orders newest first with pagination metadata", async () => {
      const res = await get(t, '/v1/orders?limit=2&page=1');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].createdAt > res.body.data[1].createdAt).toBe(true);
      expect(res.body.pagination).toEqual({
        page: 1,
        limit: 2,
        total: 5,
        totalPages: 3,
        hasNext: true,
        hasPrevious: false,
      });
    });

    it('page 3 is the last (1 item), and a page beyond it is empty, not an error', async () => {
      const last = await get(t, '/v1/orders?limit=2&page=3');
      expect(last.body.data).toHaveLength(1);
      expect(last.body.pagination).toMatchObject({ hasNext: false, hasPrevious: true });
      const beyond = await get(t, '/v1/orders?limit=2&page=9');
      expect(beyond.status).toBe(200);
      expect(beyond.body.data).toEqual([]);
    });

    it('filters by type', async () => {
      const res = await get(t, '/v1/orders?type=SELL');
      expect(res.body.pagination.total).toBe(2);
      expect(res.body.data.every((o: { type: string }) => o.type === 'SELL')).toBe(true);
    });

    it('filters by time range with offsets: from inclusive, to exclusive', async () => {
      const all = (await get(t, '/v1/orders?limit=100')).body.data as { createdAt: string }[];
      const newest = all[0].createdAt;
      const oldest = all[all.length - 1].createdAt;
      const onlyOldest = await get(
        t,
        `/v1/orders?from=${encodeURIComponent(oldest)}&to=${encodeURIComponent(all[all.length - 2].createdAt)}`,
      );
      expect(onlyOldest.body.data).toHaveLength(1);
      const fromNewest = await get(t, `/v1/orders?from=${encodeURIComponent(newest)}`);
      expect(fromNewest.body.data).toHaveLength(1);
    });

    it.each([
      ['page=0'],
      ['limit=0'],
      ['limit=1000'],
      ['page=abc'],
      ['limit=1.5'],
      ['type=HOLD'],
      ['from=2026-12-14'],
      ['from=2026-12-14T09:30:00'],
      ['from=2026-12-14T10:00:00Z&to=2026-12-14T09:00:00Z'],
    ])('400 for the invalid query %s', async (query) => {
      const res = await get(t, `/v1/orders?${query}`);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('GET /v1/orders/:id returns one order; an unknown id is 404', async () => {
      const list = await get(t, '/v1/orders?limit=1');
      const id = list.body.data[0].id;
      const one = await get(t, `/v1/orders/${id}`);
      expect(one.status).toBe(200);
      expect(one.body.id).toBe(id);
      expect((await get(t, '/v1/orders/does-not-exist')).status).toBe(404);
    });

    it("partners are isolated: B cannot read A's order or see it in history", async () => {
      const aOrder = (await get(t, '/v1/orders?limit=1', KEY_A)).body.data[0].id;
      expect((await get(t, `/v1/orders/${aOrder}`, KEY_B)).status).toBe(404);
      const bHistory = await get(t, '/v1/orders', KEY_B);
      expect(bHistory.body.pagination.total).toBe(1);
      expect(bHistory.body.data.map((o: { id: string }) => o.id)).not.toContain(aOrder);
    });

    it('history requires an API key', async () => {
      expect((await get(t, '/v1/orders', null)).status).toBe(401);
    });
  });

  describe('health', () => {
    it('GET /health is public (no API key) and not versioned', async () => {
      const res = await get(t, '/health', null);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok', time: '2026-12-12T10:15:00.000Z' });
    });
  });

  // Swagger UI itself is checked against the real built server (README: verification), because
  // @fastify/static is ESM-only and Nest cannot load it inside Jest's CommonJS sandbox.
  describe('authentication switched off (AUTH_ENABLED=false, the default outside production)', () => {
    it('needs no API key; everything runs as the single "anonymous" partner', async () => {
      const open = await createTestApp({ AUTH_ENABLED: 'false' });
      try {
        const created = await post(open, orderBody(), null);
        expect(created.status).toBe(201);
        // Keys are ignored entirely: a wrong key and no key see the same data.
        expect((await get(open, '/v1/orders', null)).body.pagination.total).toBe(1);
        expect((await get(open, '/v1/orders', 'any-wrong-key')).body.pagination.total).toBe(1);
        expect((await get(open, `/v1/orders/${created.body.id}`, null)).status).toBe(200);
      } finally {
        await closeApp(open.app);
      }
    });

    it('logs the partner as "anonymous"', async () => {
      const lines: Record<string, unknown>[] = [];
      configureLogger({
        level: 'debug',
        pretty: false,
        destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk)) },
      });
      const open = await createTestApp({ AUTH_ENABLED: 'false' });
      try {
        await post(open, orderBody(), null);
        const access = lines.find((l) => l.source === 'HttpAccess.onResponse');
        expect(access).toMatchObject({ status: 201, partnerId: 'anonymous' });
      } finally {
        configureLogger({ level: 'silent', pretty: false });
        await closeApp(open.app);
      }
    });
  });

  describe('API documentation', () => {
    it('is not served when disabled (the default in production)', async () => {
      expect((await get(t, '/docs', null)).status).toBe(404);
    });
  });

  describe('logging', () => {
    afterEach(() => configureLogger({ level: 'silent', pretty: false }));

    it('every log line names its source function and carries the same trace id as the response', async () => {
      const lines: Record<string, unknown>[] = [];
      configureLogger({
        level: 'debug',
        pretty: false,
        destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk)) },
      });

      const res = await post(t, orderBody()).set('X-Trace-Id', 'trace-from-gateway-1');
      expect(res.headers['x-trace-id']).toBe('trace-from-gateway-1'); // a valid inbound id is reused

      const mine = lines.filter((l) => l.traceId === 'trace-from-gateway-1');
      const sources = mine.map((l) => l.source);
      expect(sources).toEqual(
        expect.arrayContaining([
          'ProviderRouter.quote',
          'MarketCalendar.nextExecution',
          'InMemoryOrdersRepository.save',
          'OrdersService.createOrder',
          'HttpAccess.onResponse',
        ]),
      );
      expect(
        lines.every((l) => typeof l.source === 'string' && (l.source as string).includes('.')),
      ).toBe(true);

      const access = mine.find((l) => l.source === 'HttpAccess.onResponse');
      expect(access).toMatchObject({
        method: 'POST',
        path: '/v1/orders',
        status: 201,
        partnerId: 'partnerA',
      });
      expect(typeof access?.responseTimeMs).toBe('number');
      expect(access?.msg).toMatch(/^POST \/v1\/orders 201 \d+(\.\d+)?ms$/);
    });

    it('never logs request bodies, amounts, query strings or API keys', async () => {
      const lines: string[] = [];
      configureLogger({
        level: 'debug',
        pretty: false,
        destination: { write: (chunk: string) => void lines.push(chunk) },
      });
      await post(t, orderBody({ amount: '777.77' }));
      await get(t, '/v1/orders?type=BUY&limit=5');
      await post(t, orderBody(), 'wrong-key-value-999');
      const all = lines.join('');
      expect(all).not.toContain('777.77');
      expect(all).not.toContain('limit=5');
      expect(all).not.toContain(KEY_A);
      expect(all).not.toContain('wrong-key-value-999');
    });

    it('replaces an unsafe inbound trace id with a generated one (log injection guard)', async () => {
      const res = await post(t, orderBody()).set('X-Trace-Id', 'bad id\twith spaces');
      expect(res.headers['x-trace-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });
});
