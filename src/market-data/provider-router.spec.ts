import { D } from '../common/decimal/decimal';
import { configureLogger } from '../common/logging/scoped-logger';
import { FixedClock } from '../common/clock/fixed-clock';
import { ProviderRouter, RoutedProvider } from './provider-router';
import { PriceProvider, PriceQuote } from './providers/price-provider';
import { StaticPriceProvider } from './providers/static-price.provider';

const clock = new FixedClock('2026-12-14T15:00:00Z');

/** Provider that answers with `price`, or behaves as instructed by `mode`. */
function fakeProvider(
  name: string,
  mode: 'ok' | 'fail' | 'hang' = 'ok',
  price = '100',
): PriceProvider & { calls: number } {
  const provider = {
    name,
    calls: 0,
    getQuotes(symbols: readonly string[]): Promise<PriceQuote[]> {
      provider.calls += 1;
      if (mode === 'fail') return Promise.reject(new Error('boom'));
      if (mode === 'hang') return new Promise(() => undefined); // never settles
      return Promise.resolve(
        symbols.map((symbol) => ({ symbol, price: new D(price), quotedAt: clock.now() })),
      );
    },
  };
  return provider;
}

const entry = (provider: PriceProvider, weight: number, timeoutMs = 50): RoutedProvider => ({
  provider,
  weight,
  timeoutMs,
});

/** Counts which provider served each of `n` orders. */
async function distribution(router: ProviderRouter, n: number): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (let i = 0; i < n; i += 1) {
    const result = await router.quote(['AAPL']);
    const name = result?.provider ?? 'none';
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

describe('ProviderRouter', () => {
  describe('weighted routing (smooth weighted round-robin)', () => {
    it('50/50 alternates and is EXACTLY even', async () => {
      const router = new ProviderRouter([
        entry(fakeProvider('a'), 50),
        entry(fakeProvider('b'), 50),
      ]);
      expect(await distribution(router, 100)).toEqual({ a: 50, b: 50 });
    });

    it('70/30 yields exactly 70 and 30 out of 100', async () => {
      const router = new ProviderRouter([
        entry(fakeProvider('a'), 70),
        entry(fakeProvider('b'), 30),
      ]);
      expect(await distribution(router, 100)).toEqual({ a: 70, b: 30 });
    });

    it('spreads the heavier provider evenly instead of in bursts', async () => {
      const router = new ProviderRouter([
        entry(fakeProvider('a'), 80),
        entry(fakeProvider('b'), 20),
      ]);
      const order: string[] = [];
      for (let i = 0; i < 10; i += 1) order.push((await router.quote(['X']))!.provider);
      expect(order.join('')).not.toContain('bb'); // the lighter provider is never used twice in a row
    });

    it('a single provider always serves', async () => {
      const router = new ProviderRouter([entry(fakeProvider('only'), 100)]);
      expect(await distribution(router, 5)).toEqual({ only: 5 });
    });
  });

  describe('failover', () => {
    it('falls back to the next provider when the chosen one throws', async () => {
      const bad = fakeProvider('bad', 'fail');
      const good = fakeProvider('good');
      const router = new ProviderRouter([entry(bad, 50), entry(good, 50)]);
      expect(await distribution(router, 10)).toEqual({ good: 10 });
      expect(bad.calls).toBe(5); // tried first on every other order
    });

    it('falls back when a provider exceeds its timeout', async () => {
      const slow = fakeProvider('slow', 'hang');
      const router = new ProviderRouter([entry(slow, 100, 20), entry(fakeProvider('fast'), 0)]);
      const result = await router.quote(['AAPL']);
      expect(result?.provider).toBe('fast');
    });

    it('returns null when every provider fails', async () => {
      const router = new ProviderRouter([
        entry(fakeProvider('a', 'fail'), 50),
        entry(fakeProvider('b', 'hang'), 50, 20),
      ]);
      expect(await router.quote(['AAPL'])).toBeNull();
    });

    it('returns null when no provider is configured', async () => {
      const router = new ProviderRouter([]);
      expect(router.size).toBe(0);
      expect(await router.quote(['AAPL'])).toBeNull();
    });
  });

  it('serves a whole order from one provider (consistent pricing)', async () => {
    const a = fakeProvider('a', 'ok', '100');
    const router = new ProviderRouter([entry(a, 100)]);
    const result = await router.quote(['AAPL', 'TSLA', 'MSFT']);
    expect(a.calls).toBe(1); // one batch call, not one per symbol
    expect([...result!.quotes.keys()]).toEqual(['AAPL', 'TSLA', 'MSFT']);
  });
});

describe('ProviderRouter observability', () => {
  afterEach(() => configureLogger({ level: 'silent', pretty: false }));

  it('logs how long each provider call took (durationMs), for successes and failures', async () => {
    const lines: Record<string, unknown>[] = [];
    configureLogger({
      level: 'debug',
      pretty: false,
      destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk)) },
    });
    const router = new ProviderRouter([
      entry(fakeProvider('bad', 'fail'), 60),
      entry(fakeProvider('good'), 40),
    ]);
    await router.quote(['AAPL']);

    const failed = lines.find((l) => l.msg === 'provider failed, trying next');
    const answered = lines.find((l) => l.msg === 'provider answered');
    expect(failed).toMatchObject({ source: 'ProviderRouter.quote', provider: 'bad' });
    expect(answered).toMatchObject({ source: 'ProviderRouter.quote', provider: 'good' });
    expect(typeof failed?.durationMs).toBe('number');
    expect(typeof answered?.durationMs).toBe('number');
    expect(answered?.durationMs as number).toBeGreaterThanOrEqual(0);
  });
});

describe('StaticPriceProvider', () => {
  it('prices every symbol at the default and honours per-symbol overrides', async () => {
    const provider = new StaticPriceProvider(
      'static-a',
      new D('100'),
      { AAPL: new D('190.5') },
      clock,
    );
    const quotes = await provider.getQuotes(['AAPL', 'TSLA']);
    expect(quotes.map((q) => [q.symbol, q.price.toFixed()])).toEqual([
      ['AAPL', '190.5'],
      ['TSLA', '100'],
    ]);
    expect(quotes[0].quotedAt.toISOString()).toBe('2026-12-14T15:00:00.000Z');
  });
});
