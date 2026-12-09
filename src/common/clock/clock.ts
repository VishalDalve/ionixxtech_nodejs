/**
 * Time source abstraction.
 *
 * Why: code that calls `new Date()` directly cannot be tested ("what happens on a Saturday?").
 * Depending on this abstract class lets tests inject a frozen clock (Dependency Inversion).
 * The abstract class doubles as the NestJS injection token.
 */
export abstract class Clock {
  /** Returns the current instant. */
  abstract now(): Date;
}

/** Production clock backed by the system time (always an absolute UTC instant). */
export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
