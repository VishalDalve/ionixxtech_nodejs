import { Clock } from './clock';

/**
 * Test clock: time stands still until you move it. Lets tests ask "what happens on a Saturday?"
 * or "after the idempotency key expired?" deterministically.
 *
 * @example const clock = new FixedClock('2026-12-12T10:15:00Z'); clock.advance(60_000);
 */
export class FixedClock extends Clock {
  private current: Date;

  constructor(initial: string | Date) {
    super();
    this.current = new Date(initial);
  }

  now(): Date {
    return new Date(this.current);
  }

  /** Jumps to an absolute instant. */
  set(instant: string | Date): void {
    this.current = new Date(instant);
  }

  /** Moves time forward by `ms` milliseconds. */
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}
