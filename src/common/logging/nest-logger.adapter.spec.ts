import { NestLoggerAdapter } from './nest-logger.adapter';
import { configureLogger } from './scoped-logger';

describe('NestLoggerAdapter (routes NestJS framework logs through our structured logger)', () => {
  const lines: Record<string, unknown>[] = [];
  const adapter = new NestLoggerAdapter();

  beforeEach(() => {
    lines.length = 0;
    configureLogger({
      level: 'debug',
      pretty: false,
      destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk)) },
    });
  });
  afterAll(() => configureLogger({ level: 'silent', pretty: false }));

  it('names the Nest context as the feature and logs routine messages at debug level', () => {
    adapter.log('Mapped {/orders, POST} route', 'RouterExplorer');
    expect(lines[0]).toMatchObject({
      level: 'debug',
      source: 'RouterExplorer.framework',
      msg: 'Mapped {/orders, POST} route',
    });
  });

  it('keeps warnings and errors at their level, including the stack', () => {
    adapter.warn('careful', 'Ctx');
    adapter.error('failed', 'stack-trace-text', 'Ctx');
    expect(lines[0]).toMatchObject({ level: 'warn', source: 'Ctx.framework' });
    expect(lines[1]).toMatchObject({ level: 'error', stack: 'stack-trace-text' });
  });

  it('maps debug, verbose and fatal, and falls back to a default context', () => {
    adapter.debug('d');
    adapter.verbose('v');
    adapter.fatal('f');
    expect(lines.map((l) => [l.level, l.source])).toEqual([
      ['debug', 'Nest.framework'],
      ['debug', 'Nest.framework'],
      ['error', 'Nest.framework'],
    ]);
  });
});
