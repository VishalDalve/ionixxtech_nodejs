import type { Clock } from '../../common/clock/clock';
import { AppError } from '../../common/errors/app-error';
import { ErrorCode } from '../../common/errors/error-catalog';
import { ScopedLogger } from '../../common/logging/scoped-logger';

interface Entry {
  /** Hash of the request body that first used this key. */
  fingerprint: string;
  /** The (possibly still running) result. Concurrent duplicates await the same promise. */
  result: Promise<unknown>;
  expiresAt: number;
}

/**
 * Makes retried POSTs safe: the same `Idempotency-Key` with the same body returns the ORIGINAL
 * result instead of creating a second order.
 *
 * Race safety: the entry (holding the in-flight promise) is stored synchronously, before any
 * `await`. A duplicate arriving while the first request is still running therefore finds the entry
 * and waits for the same promise. In a multi-instance deployment this role moves to a database
 * unique constraint or Redis `SET NX`.
 */
export class IdempotencyStore {
  private readonly log = new ScopedLogger('IdempotencyStore');
  private readonly entries = new Map<string, Entry>();

  /**
   * @param ttlMs      How long a key is remembered.
   * @param maxEntries Cap on remembered keys (oldest dropped first).
   */
  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
    private readonly clock: Clock,
  ) {}

  /**
   * Runs `factory` once per key. A repeat returns the first result with `replayed: true`.
   * Reusing a key with a different body throws a 409 IDEMPOTENCY_CONFLICT.
   * A failed run is forgotten, so the client can retry it.
   *
   * @param key         `partnerId:idempotencyKey` (scoped per partner).
   * @param fingerprint Hash of the request body.
   * @example const { value, replayed } = await store.run(key, hash, () => createOrder());
   */
  async run<T>(
    key: string,
    fingerprint: string,
    factory: () => Promise<T>,
  ): Promise<{ value: T; replayed: boolean }> {
    const now = this.clock.now().getTime();
    const existing = this.entries.get(key);

    if (existing && existing.expiresAt > now) {
      if (existing.fingerprint !== fingerprint) {
        this.log.warn('run', 'idempotency key reused with a different body');
        throw new AppError(ErrorCode.IDEMPOTENCY_CONFLICT);
      }
      this.log.debug('run', 'replaying stored result');
      return { value: (await existing.result) as T, replayed: true };
    }

    const result = factory(); // starts running now; stored below before anything can interleave
    this.entries.set(key, { fingerprint, result, expiresAt: now + this.ttlMs });
    this.enforceCapacity();
    try {
      return { value: await result, replayed: false };
    } catch (err) {
      if (this.entries.get(key)?.result === result) this.entries.delete(key);
      throw err;
    }
  }

  /** Drops the oldest keys when the store grows beyond its cap. */
  private enforceCapacity(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }
}
