import { FixedClock } from '../../common/clock/fixed-clock';
import { AppError } from '../../common/errors/app-error';
import { ErrorCode } from '../../common/errors/error-catalog';
import { IdempotencyStore } from './idempotency.store';

const HOUR = 3_600_000;

describe('IdempotencyStore', () => {
  let clock: FixedClock;
  let store: IdempotencyStore;
  beforeEach(() => {
    clock = new FixedClock('2026-12-14T15:00:00Z');
    store = new IdempotencyStore(HOUR, 100, clock);
  });

  it('runs the factory once and replays the original result for the same key and body', async () => {
    const factory = jest.fn(async () => ({ id: 'order-1' }));
    const first = await store.run('p:k', 'hash', factory);
    const second = await store.run('p:k', 'hash', factory);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ value: { id: 'order-1' }, replayed: false });
    expect(second.replayed).toBe(true);
    expect(second.value).toBe(first.value);
  });

  it('rejects the same key with a different body (409 IDEMPOTENCY_CONFLICT)', async () => {
    await store.run('p:k', 'hash-1', async () => 'a');
    const error = await store
      .run('p:k', 'hash-2', async () => 'b')
      .catch((e: unknown) => e as AppError);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(ErrorCode.IDEMPOTENCY_CONFLICT);
    expect((error as AppError).status).toBe(409);
  });

  it('is race-safe: concurrent duplicates share ONE in-flight execution', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const factory = jest.fn(async () => {
      await gate; // still running while the duplicates arrive
      return 'created';
    });
    const first = store.run('p:k', 'h', factory);
    const second = store.run('p:k', 'h', factory);
    const third = store.run('p:k', 'h', factory);
    release();
    const results = await Promise.all([first, second, third]);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.replayed)).toEqual([false, true, true]);
  });

  it('keeps keys of different partners apart', async () => {
    const factory = jest.fn(async () => 'x');
    await store.run('partnerA:k', 'h', factory);
    await store.run('partnerB:k', 'h', factory);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('forgets a failed run so the client can retry it', async () => {
    const failing = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('ok');
    await expect(store.run('p:k', 'h', failing)).rejects.toThrow('boom');
    const retry = await store.run('p:k', 'h', failing);
    expect(retry).toEqual({ value: 'ok', replayed: false });
  });

  it('forgets a key after the TTL', async () => {
    const factory = jest.fn(async () => 'x');
    await store.run('p:k', 'h', factory);
    clock.advance(HOUR + 1);
    const again = await store.run('p:k', 'h', factory);
    expect(again.replayed).toBe(false);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('drops the oldest key when the capacity is exceeded', async () => {
    const small = new IdempotencyStore(HOUR, 2, clock);
    const factory = jest.fn(async () => 'x');
    await small.run('p:1', 'h', factory);
    await small.run('p:2', 'h', factory);
    await small.run('p:3', 'h', factory);
    expect((await small.run('p:1', 'h', factory)).replayed).toBe(false); // evicted, so it runs again
  });
});
