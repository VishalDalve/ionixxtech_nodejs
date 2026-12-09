import { IANAZone } from 'luxon';
import { z } from 'zod';
import { D, Dec } from '../common/decimal/decimal';
import { sha256Hex } from '../common/crypto/hash';
import type { SplitPolicy } from '../splitting/types';

/** NestJS injection token for the validated {@link AppConfig}. */
export const APP_CONFIG = Symbol('APP_CONFIG');

/** One configured price source. */
export interface PriceProviderConfig {
  name: string;
  type: 'static';
  /** Share of orders routed to this provider first (all enabled weights must sum to 100). */
  weight: number;
  enabled: boolean;
  /** Hard time limit for one lookup before we fail over to the next provider. */
  timeoutMs: number;
  /** Per-symbol price overrides; every other symbol uses `FIXED_PRICE`. */
  prices: Record<string, Dec>;
}

export interface ApiKeyConfig {
  partnerId: string;
  /** sha256 hex of the key. Raw keys are never stored in config. */
  keyHash: string;
}

/** Fully validated, typed application configuration. */
export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  trustProxy: boolean;
  bodyLimitBytes: number;
  swaggerEnabled: boolean;
  log: { level: 'debug' | 'info' | 'warn' | 'error' | 'silent'; pretty: boolean };
  rateLimit: { ttlMs: number; limit: number };
  /** When false, no API key is checked and every request runs as the `anonymous` partner. */
  authEnabled: boolean;
  apiKeys: ApiKeyConfig[];
  /** True when auth is on, no API_KEYS were provided and the built-in dev key is active (never in production). */
  usingDevApiKey: boolean;
  order: SplitPolicy & { fixedPrice: Dec };
  storage: { maxStoredOrders: number; idempotencyTtlMs: number };
  market: { timeZone: string; open: string; close: string };
  pricing: { providers: PriceProviderConfig[]; fallbackPolicy: 'fixed' | 'fail' };
}

/** Thrown when configuration is invalid. Carries every problem so they can all be fixed at once. */
export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n - ${issues.join('\n - ')}`);
    this.name = 'ConfigError';
  }
}

/** Key for the built-in development API key. Documented in the README, refused in production. */
const DEV_API_KEY = 'demo-key';
const DEFAULT_PROVIDERS =
  '[{"name":"static-a","type":"static","weight":50},{"name":"static-b","type":"static","weight":50}]';

const decimalText = z.string().regex(/^\d{1,15}(\.\d{1,8})?$/, 'must be a plain positive decimal');
const integer = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:mm (24h)');
const rounding = z.enum(['UP', 'DOWN', 'HALF_UP', 'HALF_EVEN']);

/** Schema of the raw environment variables (all arrive as strings). */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: integer(1, 65535),
  HOST: z.string().min(1),
  TRUST_PROXY: flag,
  BODY_LIMIT_BYTES: integer(1024, 10_485_760),
  SWAGGER_ENABLED: flag,
  AUTH_ENABLED: flag,
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']),
  LOG_PRETTY: flag,
  RATE_LIMIT_TTL_SECONDS: integer(1, 3600),
  RATE_LIMIT_MAX: integer(1, 100_000),
  QUANTITY_DECIMAL_PLACES: integer(0, 8),
  QTY_ROUNDING_BUY: rounding,
  QTY_ROUNDING_SELL: rounding,
  AMOUNT_SCALE: integer(0, 4),
  AMOUNT_EXCESS_PRECISION: z.enum(['REJECT', 'ROUND']),
  AMOUNT_ROUNDING_MODE: rounding,
  WEIGHT_SCALE: integer(0, 8),
  PRICE_SCALE: integer(0, 8),
  FIXED_PRICE: decimalText,
  MIN_ORDER_AMOUNT: decimalText,
  MAX_ORDER_AMOUNT: decimalText,
  MAX_HOLDINGS: integer(1, 500),
  MAX_STORED_ORDERS: integer(1, 1_000_000),
  IDEMPOTENCY_TTL_SECONDS: integer(1, 604_800),
  MARKET_TZ: z
    .string()
    .refine((zone) => IANAZone.isValidZone(zone), 'must be a valid IANA time zone'),
  MARKET_OPEN: clock,
  MARKET_CLOSE: clock,
  PRICE_FALLBACK_POLICY: z.enum(['fixed', 'fail']),
});

/** Schema of the PRICE_PROVIDERS JSON value. */
const providersSchema = z.array(
  z.object({
    name: z.string().regex(/^[a-z0-9_-]{1,32}$/i),
    type: z.literal('static'),
    weight: z.number().int().min(0).max(100),
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().min(10).max(5000).default(200),
    prices: z.record(z.string(), decimalText).default({}),
  }),
);

/** Treats an unset or empty variable as "use the default". */
function pick(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  const value = env[key];
  return value === undefined || value === '' ? fallback : value;
}

/** Formats zod issues as `PATH: message` lines. */
function describe(error: z.ZodError, prefix = ''): string[] {
  return error.issues.map((i) => `${prefix}${i.path.join('.') || '(root)'}: ${i.message}`);
}

/** Parses `API_KEYS=partnerA:<sha256hex>,partnerB:<sha256hex>`. */
function parseApiKeys(raw: string, issues: string[]): ApiKeyConfig[] {
  const keys: ApiKeyConfig[] = [];
  for (const entry of raw
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)) {
    const [partnerId, keyHash, ...rest] = entry.split(':');
    if (
      !partnerId ||
      !keyHash ||
      rest.length > 0 ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(partnerId) ||
      !/^[a-f0-9]{64}$/.test(keyHash)
    ) {
      issues.push('API_KEYS: each entry must look like partnerId:<64 hex chars sha256 of the key>');
      continue;
    }
    if (keys.some((k) => k.partnerId === partnerId))
      issues.push(`API_KEYS: duplicate partner id "${partnerId}"`);
    keys.push({ partnerId, keyHash });
  }
  return keys;
}

/** Parses and validates the PRICE_PROVIDERS JSON. */
function parseProviders(raw: string, issues: string[]): PriceProviderConfig[] {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    issues.push('PRICE_PROVIDERS: must be valid JSON');
    return [];
  }
  const parsed = providersSchema.safeParse(json);
  if (!parsed.success) {
    issues.push(...describe(parsed.error, 'PRICE_PROVIDERS.'));
    return [];
  }
  const providers = parsed.data.map((p) => ({
    ...p,
    prices: Object.fromEntries(
      Object.entries(p.prices).map(([symbol, price]) => [symbol.toUpperCase(), new D(price)]),
    ),
  }));
  const names = new Set<string>();
  for (const p of providers) {
    if (names.has(p.name)) issues.push(`PRICE_PROVIDERS: duplicate provider name "${p.name}"`);
    names.add(p.name);
  }
  const enabledWeight = providers.filter((p) => p.enabled).reduce((sum, p) => sum + p.weight, 0);
  if (providers.some((p) => p.enabled) && enabledWeight !== 100) {
    issues.push(
      `PRICE_PROVIDERS: weights of enabled providers must sum to 100 (got ${enabledWeight})`,
    );
  }
  return providers;
}

/**
 * Reads and validates configuration from environment variables. Every setting has a default, so
 * the app starts with an empty environment in development. Invalid values throw {@link ConfigError}
 * listing ALL problems, so a misconfigured deployment fails at boot instead of at the first request.
 *
 * Authentication is off by default outside production (`AUTH_ENABLED=true` turns it on). In
 * production it is always on, API_KEYS is mandatory, and the built-in demo key is refused.
 *
 * @example const config = loadConfig({ NODE_ENV: 'test' });
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = pick(env, 'NODE_ENV', 'development');
  const isDev = nodeEnv === 'development';
  const raw = {
    NODE_ENV: nodeEnv,
    PORT: pick(env, 'PORT', '3000'),
    HOST: pick(env, 'HOST', '0.0.0.0'),
    TRUST_PROXY: pick(env, 'TRUST_PROXY', 'false'),
    BODY_LIMIT_BYTES: pick(env, 'BODY_LIMIT_BYTES', '102400'),
    SWAGGER_ENABLED: pick(env, 'SWAGGER_ENABLED', nodeEnv === 'production' ? 'false' : 'true'),
    // Off by default outside production (nothing to configure when testing); always on in production.
    AUTH_ENABLED: pick(env, 'AUTH_ENABLED', nodeEnv === 'production' ? 'true' : 'false'),
    LOG_LEVEL: pick(env, 'LOG_LEVEL', nodeEnv === 'test' ? 'silent' : 'info'),
    LOG_PRETTY: pick(env, 'LOG_PRETTY', isDev ? 'true' : 'false'),
    RATE_LIMIT_TTL_SECONDS: pick(env, 'RATE_LIMIT_TTL_SECONDS', '60'),
    RATE_LIMIT_MAX: pick(env, 'RATE_LIMIT_MAX', '120'),
    QUANTITY_DECIMAL_PLACES: pick(env, 'QUANTITY_DECIMAL_PLACES', '3'),
    QTY_ROUNDING_BUY: pick(env, 'QTY_ROUNDING_BUY', 'UP'),
    QTY_ROUNDING_SELL: pick(env, 'QTY_ROUNDING_SELL', 'DOWN'),
    AMOUNT_SCALE: pick(env, 'AMOUNT_SCALE', '2'),
    AMOUNT_EXCESS_PRECISION: pick(env, 'AMOUNT_EXCESS_PRECISION', 'REJECT'),
    AMOUNT_ROUNDING_MODE: pick(env, 'AMOUNT_ROUNDING_MODE', 'HALF_EVEN'),
    WEIGHT_SCALE: pick(env, 'WEIGHT_SCALE', '4'),
    PRICE_SCALE: pick(env, 'PRICE_SCALE', '4'),
    FIXED_PRICE: pick(env, 'FIXED_PRICE', '100'),
    MIN_ORDER_AMOUNT: pick(env, 'MIN_ORDER_AMOUNT', '1'),
    MAX_ORDER_AMOUNT: pick(env, 'MAX_ORDER_AMOUNT', '100000000'),
    MAX_HOLDINGS: pick(env, 'MAX_HOLDINGS', '50'),
    MAX_STORED_ORDERS: pick(env, 'MAX_STORED_ORDERS', '10000'),
    IDEMPOTENCY_TTL_SECONDS: pick(env, 'IDEMPOTENCY_TTL_SECONDS', '86400'),
    MARKET_TZ: pick(env, 'MARKET_TZ', 'America/New_York'),
    MARKET_OPEN: pick(env, 'MARKET_OPEN', '09:30'),
    MARKET_CLOSE: pick(env, 'MARKET_CLOSE', '16:00'),
    PRICE_FALLBACK_POLICY: pick(env, 'PRICE_FALLBACK_POLICY', 'fixed'),
  };

  const parsed = envSchema.safeParse(raw);
  const issues: string[] = parsed.success ? [] : describe(parsed.error);

  // Authentication. Off by default outside production. When on: API_KEYS is required in
  // production, and a documented demo key is used elsewhere if none are configured.
  const authEnabled = raw.AUTH_ENABLED === 'true';
  const apiKeysRaw = pick(env, 'API_KEYS', '');
  let usingDevApiKey = false;
  let apiKeys: ApiKeyConfig[] = [];
  if (nodeEnv === 'production' && !authEnabled) {
    issues.push('AUTH_ENABLED: authentication cannot be disabled in production');
  }
  if (authEnabled) {
    if (apiKeysRaw) {
      apiKeys = parseApiKeys(apiKeysRaw, issues);
    } else if (nodeEnv === 'production') {
      issues.push('API_KEYS: required in production (format partnerId:<sha256 hex>,...)');
    } else {
      apiKeys = [{ partnerId: 'demo', keyHash: sha256Hex(DEV_API_KEY) }];
      usingDevApiKey = true;
    }
  }

  const providers = parseProviders(pick(env, 'PRICE_PROVIDERS', DEFAULT_PROVIDERS), issues);

  if (!parsed.success) throw new ConfigError(issues);
  const e = parsed.data;
  if (e.MARKET_OPEN >= e.MARKET_CLOSE) issues.push('MARKET_OPEN must be earlier than MARKET_CLOSE');
  const minAmount = new D(e.MIN_ORDER_AMOUNT);
  const maxAmount = new D(e.MAX_ORDER_AMOUNT);
  if (minAmount.lte(0) || minAmount.gt(maxAmount))
    issues.push('MIN_ORDER_AMOUNT must be > 0 and <= MAX_ORDER_AMOUNT');
  if (new D(e.FIXED_PRICE).lte(0)) issues.push('FIXED_PRICE must be greater than 0');
  if (issues.length > 0) throw new ConfigError(issues);

  const fixedPrice = new D(e.FIXED_PRICE);
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    trustProxy: e.TRUST_PROXY,
    bodyLimitBytes: e.BODY_LIMIT_BYTES,
    swaggerEnabled: e.SWAGGER_ENABLED,
    log: { level: e.LOG_LEVEL, pretty: e.LOG_PRETTY },
    rateLimit: { ttlMs: e.RATE_LIMIT_TTL_SECONDS * 1000, limit: e.RATE_LIMIT_MAX },
    authEnabled,
    apiKeys,
    usingDevApiKey,
    order: {
      quantityDecimalPlaces: e.QUANTITY_DECIMAL_PLACES,
      qtyRoundingBuy: e.QTY_ROUNDING_BUY,
      qtyRoundingSell: e.QTY_ROUNDING_SELL,
      amountScale: e.AMOUNT_SCALE,
      amountExcessPrecision: e.AMOUNT_EXCESS_PRECISION,
      amountRoundingMode: e.AMOUNT_ROUNDING_MODE,
      weightScale: e.WEIGHT_SCALE,
      priceScale: e.PRICE_SCALE,
      minOrderAmount: minAmount,
      maxOrderAmount: maxAmount,
      maxHoldings: e.MAX_HOLDINGS,
      fixedPrice,
    },
    storage: {
      maxStoredOrders: e.MAX_STORED_ORDERS,
      idempotencyTtlMs: e.IDEMPOTENCY_TTL_SECONDS * 1000,
    },
    market: { timeZone: e.MARKET_TZ, open: e.MARKET_OPEN, close: e.MARKET_CLOSE },
    pricing: { providers, fallbackPolicy: e.PRICE_FALLBACK_POLICY },
  };
}
