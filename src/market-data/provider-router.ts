import { ScopedLogger } from '../common/logging/scoped-logger';
import { PriceProvider, PriceQuote } from './providers/price-provider';

/** Milliseconds since `startedAt` (a `performance.now()` value), rounded to 2 decimals. */
function elapsedMs(startedAt: number): number {
  return Math.round((performance.now() - startedAt) * 100) / 100;
}

/** A provider plus its routing settings. */
export interface RoutedProvider {
  provider: PriceProvider;
  /** Share of orders sent here first (relative weight, e.g. 50 and 50). */
  weight: number;
  /** Lookup time limit before failing over. */
  timeoutMs: number;
}

/** Quotes for one order, all from the same provider. */
export interface RoutedQuotes {
  provider: string;
  quotes: Map<string, PriceQuote>;
}

/**
 * Chooses which price provider serves each order and fails over when one is down.
 *
 * - Weighted routing uses "smooth weighted round-robin": with weights 50/50 the providers alternate
 *   exactly, with 70/30 you get a repeating 7:3 pattern. It is deterministic (unlike random
 *   choice), so the split is exact and easy to test.
 * - One provider serves a whole order, so every line is priced from the same source at the same
 *   moment (consistent and easy to audit).
 * - If the chosen provider errors or exceeds its timeout, the next provider is tried, heaviest first.
 */
export class ProviderRouter {
  private readonly log = new ScopedLogger('ProviderRouter');
  private readonly currentWeights: number[];
  private readonly totalWeight: number;

  /** @param entries Enabled providers in configuration order. */
  constructor(private readonly entries: readonly RoutedProvider[]) {
    this.currentWeights = entries.map(() => 0);
    this.totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
  }

  /** Number of providers that can be routed to. */
  get size(): number {
    return this.entries.length;
  }

  /**
   * Fetches quotes for `symbols` from the first provider that answers.
   * Returns `null` when every provider failed (or none is configured).
   *
   * @example const result = await router.quote(['AAPL', 'TSLA']); // { provider: 'static-a', quotes }
   */
  async quote(symbols: readonly string[]): Promise<RoutedQuotes | null> {
    for (const entry of this.candidateOrder()) {
      const startedAt = performance.now();
      try {
        const quotes = await this.withTimeout(entry.provider.getQuotes(symbols), entry.timeoutMs);
        // durationMs = how long this provider took. It is the number a monitoring tool needs to
        // chart per-provider latency (p95/p99) and to alert when a provider gets slow.
        this.log.debug('quote', 'provider answered', {
          provider: entry.provider.name,
          symbols: symbols.length,
          durationMs: elapsedMs(startedAt),
        });
        return { provider: entry.provider.name, quotes: new Map(quotes.map((q) => [q.symbol, q])) };
      } catch (err) {
        this.log.warn('quote', 'provider failed, trying next', {
          provider: entry.provider.name,
          reason: err instanceof Error ? err.message : 'unknown',
          durationMs: elapsedMs(startedAt),
        });
      }
    }
    this.log.error('quote', 'all price providers failed', { providers: this.entries.length });
    return null;
  }

  /**
   * Orders providers for one order: the round-robin winner first, the rest as failover by weight.
   * Mutates the round-robin state synchronously, so concurrent requests cannot interleave.
   */
  private candidateOrder(): RoutedProvider[] {
    if (this.entries.length === 0) return [];
    let best = 0;
    this.entries.forEach((entry, i) => {
      this.currentWeights[i] += entry.weight;
      if (this.currentWeights[i] > this.currentWeights[best]) best = i;
    });
    this.currentWeights[best] -= this.totalWeight;

    const rest = this.entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ index }) => index !== best)
      .sort((a, b) => b.entry.weight - a.entry.weight || a.index - b.index)
      .map(({ entry }) => entry);
    return [this.entries[best], ...rest];
  }

  /** Rejects if `promise` does not settle within `ms`. The timer is always cleared. */
  private async withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
