import { configureLogger, redactSensitive, ScopedLogger } from './scoped-logger';
import { runWithRequestContext } from './request-context';

/** Captures pino's JSON lines in memory. */
function capture() {
  const lines: Record<string, unknown>[] = [];
  configureLogger({
    level: 'debug',
    pretty: false,
    destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk)) },
  });
  return lines;
}

afterAll(() => configureLogger({ level: 'silent', pretty: false }));

describe('ScopedLogger', () => {
  it('names the feature AND the function in a `source` field', () => {
    const lines = capture();
    new ScopedLogger('OrdersService').info('create', 'order created', { orderId: 'o-1' });
    expect(lines[0]).toMatchObject({
      level: 'info',
      source: 'OrdersService.create',
      msg: 'order created',
      orderId: 'o-1',
    });
  });

  it('adds traceId and partnerId from the current request automatically', () => {
    const lines = capture();
    const log = new ScopedLogger('PriceResolver');
    runWithRequestContext({ traceId: 'trace-123', partnerId: 'partnerA' }, () =>
      log.warn('resolve', 'fallback used'),
    );
    log.warn('resolve', 'outside any request');
    expect(lines[0]).toMatchObject({ traceId: 'trace-123', partnerId: 'partnerA', level: 'warn' });
    expect(lines[1].traceId).toBeUndefined();
  });

  it('keeps the context across await boundaries', async () => {
    const lines = capture();
    const log = new ScopedLogger('Svc');
    await runWithRequestContext({ traceId: 'async-1' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      log.info('later', 'after an await');
    });
    expect(lines[0].traceId).toBe('async-1');
  });

  it('logs errors with a stack trace only through error()', () => {
    const lines = capture();
    const log = new ScopedLogger('Svc');
    log.error('fail', 'it broke', { code: 'X' }, new Error('kaboom'));
    log.error('fail', 'non-error thrown', undefined, 'just a string');
    expect(lines[0].err).toMatchObject({ message: 'kaboom' });
    expect((lines[0].err as { stack: string }).stack).toContain('Error: kaboom');
    expect(lines[1].err).toMatchObject({ message: 'just a string' });
  });

  it('never writes credentials, even when a caller passes them by mistake', () => {
    const lines = capture();
    new ScopedLogger('Svc').info('x', 'oops', {
      apiKey: 'super-secret',
      headers: { authorization: 'Bearer abc' },
      ok: 1,
    });
    const text = JSON.stringify(lines[0]);
    expect(text).not.toContain('super-secret');
    expect(text).not.toContain('Bearer abc');
    expect(lines[0]).toMatchObject({ apiKey: '[REDACTED]', ok: 1 });
  });

  it('supports debug and warn levels', () => {
    const lines = capture();
    const log = new ScopedLogger('Svc');
    log.debug('d', 'debugging');
    log.warn('w', 'warning');
    expect(lines.map((l) => l.level)).toEqual(['debug', 'warn']);
  });
});

describe('redactSensitive', () => {
  it('redacts sensitive keys at any depth and leaves other values alone', () => {
    expect(
      redactSensitive({
        a: 1,
        'x-api-key': 'k',
        nested: { password: 'p', token: 't', fine: true },
        list: [1, 2],
      }),
    ).toEqual({
      a: 1,
      'x-api-key': '[REDACTED]',
      nested: { password: '[REDACTED]', token: '[REDACTED]', fine: true },
      list: [1, 2],
    });
  });
});
