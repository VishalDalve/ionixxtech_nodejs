import { sha256Hex } from '../common/crypto/hash';
import { ConfigError, loadConfig } from './app-config';

const KEY_A = `partnerA:${sha256Hex('key-a')}`;
const issuesOf = (env: NodeJS.ProcessEnv): string[] => {
  try {
    loadConfig(env);
  } catch (err) {
    return (err as ConfigError).issues;
  }
  throw new Error('expected loadConfig to throw');
};

describe('loadConfig', () => {
  describe('defaults (an empty environment must boot in development)', () => {
    const config = loadConfig({});

    it('uses the values documented in the README', () => {
      expect(config.port).toBe(3000);
      expect(config.order.quantityDecimalPlaces).toBe(3);
      expect(config.order.qtyRoundingBuy).toBe('UP');
      expect(config.order.qtyRoundingSell).toBe('DOWN');
      expect(config.order.amountScale).toBe(2);
      expect(config.order.amountExcessPrecision).toBe('REJECT');
      expect(config.order.fixedPrice.toFixed()).toBe('100');
      expect(config.market).toEqual({
        timeZone: 'America/New_York',
        open: '09:30',
        close: '16:00',
      });
      expect(config.pricing.fallbackPolicy).toBe('fixed');
      expect(config.storage.maxStoredOrders).toBe(10000);
    });

    it('has authentication OFF, Swagger on and pretty logs', () => {
      expect(config.authEnabled).toBe(false);
      expect(config.apiKeys).toEqual([]);
      expect(config.usingDevApiKey).toBe(false);
      expect(config.swaggerEnabled).toBe(true);
      expect(config.log.pretty).toBe(true);
    });

    it('defaults to two static providers at 50/50', () => {
      expect(config.pricing.providers.map((p) => [p.name, p.weight])).toEqual([
        ['static-a', 50],
        ['static-b', 50],
      ]);
    });
  });

  it('allows the quantity decimals to change with no code change (3 -> 7)', () => {
    expect(loadConfig({ QUANTITY_DECIMAL_PLACES: '7' }).order.quantityDecimalPlaces).toBe(7);
  });

  it('treats empty variables as unset', () => {
    expect(loadConfig({ PORT: '' }).port).toBe(3000);
  });

  it('is silent under test and quiet-by-default in production', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).log.level).toBe('silent');
    const prod = loadConfig({ NODE_ENV: 'production', API_KEYS: KEY_A });
    expect(prod.swaggerEnabled).toBe(false);
    expect(prod.log.pretty).toBe(false);
  });

  describe('API keys (only used when AUTH_ENABLED=true)', () => {
    const ON = { AUTH_ENABLED: 'true' };

    it('uses the documented dev key when auth is on and no keys are configured', () => {
      const config = loadConfig(ON);
      expect(config.usingDevApiKey).toBe(true);
      expect(config.apiKeys).toEqual([{ partnerId: 'demo', keyHash: sha256Hex('demo-key') }]);
    });

    it('ignores API_KEYS while auth is off', () => {
      expect(loadConfig({ API_KEYS: 'garbage' }).apiKeys).toEqual([]);
    });

    it('parses partnerId:hash pairs', () => {
      const config = loadConfig({
        ...ON,
        API_KEYS: `${KEY_A},partnerB:${sha256Hex('key-b')}`,
      });
      expect(config.apiKeys.map((k) => k.partnerId)).toEqual(['partnerA', 'partnerB']);
      expect(config.usingDevApiKey).toBe(false);
    });

    it('refuses to start in production without API_KEYS (no demo key)', () => {
      expect(issuesOf({ NODE_ENV: 'production' }).join()).toMatch(
        /API_KEYS: required in production/,
      );
    });

    it('rejects malformed entries and duplicate partner ids', () => {
      expect(issuesOf({ ...ON, API_KEYS: 'partnerA:not-a-hash' }).join()).toMatch(
        /API_KEYS: each entry/,
      );
      expect(issuesOf({ ...ON, API_KEYS: `${KEY_A},${KEY_A}` }).join()).toMatch(
        /duplicate partner id/,
      );
    });
  });

  describe('validation reports ALL problems at once', () => {
    it('lists every invalid setting', () => {
      const issues = issuesOf({
        PORT: '99999',
        QUANTITY_DECIMAL_PLACES: '12',
        QTY_ROUNDING_BUY: 'SIDEWAYS',
        MARKET_TZ: 'Mars/Base',
      });
      expect(issues.length).toBeGreaterThanOrEqual(4);
      expect(issues.join('\n')).toMatch(/PORT/);
      expect(issues.join('\n')).toMatch(/QUANTITY_DECIMAL_PLACES/);
      expect(issues.join('\n')).toMatch(/QTY_ROUNDING_BUY/);
      expect(issues.join('\n')).toMatch(/MARKET_TZ/);
    });

    it('rejects an open time that is not before the close time', () => {
      expect(issuesOf({ MARKET_OPEN: '17:00' }).join()).toMatch(/MARKET_OPEN must be earlier/);
    });

    it('rejects a minimum amount above the maximum, or a non-positive fixed price', () => {
      expect(issuesOf({ MIN_ORDER_AMOUNT: '10', MAX_ORDER_AMOUNT: '5' }).join()).toMatch(
        /MIN_ORDER_AMOUNT/,
      );
      expect(issuesOf({ FIXED_PRICE: '0' }).join()).toMatch(/FIXED_PRICE/);
    });
  });

  describe('PRICE_PROVIDERS', () => {
    const providers = (list: unknown) => ({ PRICE_PROVIDERS: JSON.stringify(list) });

    it('accepts custom weights, timeouts and per-symbol prices', () => {
      const config = loadConfig(
        providers([
          { name: 'a', type: 'static', weight: 70, timeoutMs: 100, prices: { aapl: '190.5' } },
          { name: 'b', type: 'static', weight: 30 },
        ]),
      );
      expect(config.pricing.providers[0].prices.AAPL.toFixed()).toBe('190.5');
      expect(config.pricing.providers[1].timeoutMs).toBe(200);
    });

    it('requires the enabled weights to sum to 100', () => {
      expect(issuesOf(providers([{ name: 'a', type: 'static', weight: 60 }])).join()).toMatch(
        /sum to 100/,
      );
    });

    it('ignores disabled providers when checking the sum', () => {
      const config = loadConfig(
        providers([
          { name: 'a', type: 'static', weight: 100 },
          { name: 'off', type: 'static', weight: 50, enabled: false },
        ]),
      );
      expect(config.pricing.providers).toHaveLength(2);
    });

    it('rejects invalid JSON, duplicate names and unknown provider types', () => {
      expect(issuesOf({ PRICE_PROVIDERS: '{nope' }).join()).toMatch(/valid JSON/);
      expect(
        issuesOf(
          providers([
            { name: 'a', type: 'static', weight: 50 },
            { name: 'a', type: 'static', weight: 50 },
          ]),
        ).join(),
      ).toMatch(/duplicate provider name/);
      expect(issuesOf(providers([{ name: 'a', type: 'http', weight: 100 }])).join()).toMatch(
        /PRICE_PROVIDERS/,
      );
    });
  });
});
