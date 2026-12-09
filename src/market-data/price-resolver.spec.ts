import { FixedClock } from '../common/clock/fixed-clock';
import { D } from '../common/decimal/decimal';
import { AppError } from '../common/errors/app-error';
import { ErrorCode } from '../common/errors/error-catalog';
import { WarningCode } from '../splitting/types';
import { FIXED_DEFAULT, PARTNER_PROVIDED, PriceResolver } from './price-resolver';
import { ProviderRouter, RoutedQuotes } from './provider-router';

const clock = new FixedClock('2026-12-14T15:00:00Z');
const FIXED = new D('100');

/** Router stub returning whatever `answer` says, and counting calls. */
function stubRouter(answer: RoutedQuotes | null) {
  const router = { calls: 0, quote: jest.fn(async () => answer) };
  return router as unknown as ProviderRouter & { quote: jest.Mock };
}

const quotes = (provider: string, prices: Record<string, string>): RoutedQuotes => ({
  provider,
  quotes: new Map(
    Object.entries(prices).map(([symbol, p]) => [
      symbol,
      { symbol, price: new D(p), quotedAt: clock.now() },
    ]),
  ),
});

describe('PriceResolver', () => {
  it('uses the partner price and does NOT call the router when every price is supplied', async () => {
    const router = stubRouter(null);
    const resolver = new PriceResolver(
      router,
      { fixedPrice: FIXED, fallbackPolicy: 'fixed' },
      clock,
    );
    const { prices, warnings } = await resolver.resolve([
      { symbol: 'AAPL', partnerPrice: new D('190.25') },
    ]);
    expect(router.quote).not.toHaveBeenCalled();
    expect(prices.get('AAPL')).toMatchObject({ source: PARTNER_PROVIDED });
    expect(prices.get('AAPL')?.price.toFixed()).toBe('190.25');
    expect(warnings).toEqual([]);
  });

  it('asks the router once, only for symbols without a partner price (partner price has priority)', async () => {
    const router = stubRouter(quotes('static-b', { TSLA: '240' }));
    const resolver = new PriceResolver(
      router,
      { fixedPrice: FIXED, fallbackPolicy: 'fixed' },
      clock,
    );
    const { prices } = await resolver.resolve([
      { symbol: 'AAPL', partnerPrice: new D('190') },
      { symbol: 'TSLA' },
    ]);
    expect(router.quote).toHaveBeenCalledTimes(1);
    expect(router.quote).toHaveBeenCalledWith(['TSLA']);
    expect(prices.get('AAPL')?.source).toBe(PARTNER_PROVIDED);
    expect(prices.get('TSLA')).toMatchObject({ source: 'static-b' });
  });

  it('falls back to the fixed price with a warning when no provider answers (policy fixed)', async () => {
    const resolver = new PriceResolver(
      stubRouter(null),
      { fixedPrice: FIXED, fallbackPolicy: 'fixed' },
      clock,
    );
    const { prices, warnings } = await resolver.resolve([{ symbol: 'AAPL' }]);
    expect(prices.get('AAPL')).toMatchObject({ source: FIXED_DEFAULT });
    expect(prices.get('AAPL')?.price.toFixed()).toBe('100');
    expect(warnings).toEqual([
      expect.objectContaining({ code: WarningCode.PRICE_SOURCE_FALLBACK, symbol: 'AAPL' }),
    ]);
  });

  it('fills only the symbols the provider could not price', async () => {
    const resolver = new PriceResolver(
      stubRouter(quotes('static-a', { AAPL: '190' })),
      { fixedPrice: FIXED, fallbackPolicy: 'fixed' },
      clock,
    );
    const { prices, warnings } = await resolver.resolve([{ symbol: 'AAPL' }, { symbol: 'ZZZ' }]);
    expect(prices.get('AAPL')?.source).toBe('static-a');
    expect(prices.get('ZZZ')?.source).toBe(FIXED_DEFAULT);
    expect(warnings).toHaveLength(1);
  });

  it('rejects with 503 PRICE_UNAVAILABLE when policy is fail and no provider answers', async () => {
    const resolver = new PriceResolver(
      stubRouter(null),
      { fixedPrice: FIXED, fallbackPolicy: 'fail' },
      clock,
    );
    const error = await resolver.resolve([{ symbol: 'AAPL' }]).catch((e: unknown) => e as AppError);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(ErrorCode.PRICE_UNAVAILABLE);
    expect((error as AppError).status).toBe(503);
  });
});
