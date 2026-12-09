import { DateTime } from 'luxon';
import { AppError } from '../common/errors/app-error';
import { ErrorCode } from '../common/errors/error-catalog';
import { ScopedLogger } from '../common/logging/scoped-logger';
import { OrderWarning, WarningCode } from '../splitting/types';
import { CalendarData, CalendarDay } from './calendar-data';

/** Market hours and zone (from configuration). */
export interface MarketHours {
  timeZone: string;
  /** `HH:mm` in market time. */
  open: string;
  close: string;
}

/** When an order will run. */
export interface ExecutionSchedule {
  /** Absolute instant (UTC). The canonical value returned as `executeAt`. */
  executeAt: Date;
  /** The same instant written with the market zone's offset, e.g. `2026-12-14T09:30:00.000-05:00`. */
  executeAtMarketLocal: string;
  marketTimeZone: string;
  /** True when the market is open right now and the order runs immediately. */
  immediate: boolean;
  warnings: OrderWarning[];
}

/** How much of the static calendar is left. */
export interface CoverageStatus {
  validThrough: string;
  /** Days from `now` (market date) to `validThrough`. Negative once expired. */
  daysRemaining: number;
}

/** Look at most this many days ahead, so a bad calendar can never loop forever. */
const MAX_LOOKAHEAD_DAYS = 14;

/** Parses `HH:mm` into numbers. Callers pass already-validated values. */
function parseClock(value: string): { hour: number; minute: number } {
  const [hour, minute] = value.split(':').map(Number);
  return { hour, minute };
}

/**
 * Decides WHEN an order should execute.
 *
 * Rules: the market trades Mon-Fri during `open`-`close` in the market's own time zone, except
 * the days listed in the static calendar (closed days, early closes). A request made while the
 * market is open runs immediately, otherwise at the next open.
 *
 * All wall-clock logic runs in the market zone with Luxon (immutable, DST-safe). The server's
 * local zone is never used. Open is inclusive, close is exclusive.
 */
export class MarketCalendar {
  private readonly log = new ScopedLogger('MarketCalendar');
  private readonly exceptions = new Map<string, CalendarDay>();

  /**
   * Validates the calendar data once at construction, so bad data stops the app at boot.
   *
   * @param hours Market zone and regular hours.
   * @param data  Static exceptions (see `NYSE_CALENDAR`).
   */
  constructor(
    private readonly hours: MarketHours,
    private readonly data: CalendarData,
  ) {
    for (const day of data.days) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !DateTime.fromISO(day.date).isValid) {
        throw new Error(`Calendar: invalid date "${day.date}"`);
      }
      if (this.exceptions.has(day.date)) throw new Error(`Calendar: duplicate date ${day.date}`);
      if (day.date < data.validFrom || day.date > data.validThrough) {
        throw new Error(`Calendar: ${day.date} is outside the validity window`);
      }
      if (
        day.type === 'EARLY_CLOSE' &&
        (!day.close || day.close <= hours.open || day.close >= hours.close)
      ) {
        throw new Error(`Calendar: ${day.date} needs an early close between open and close`);
      }
      this.exceptions.set(day.date, day);
    }
    if (data.validFrom > data.validThrough)
      throw new Error('Calendar: validFrom is after validThrough');
  }

  /**
   * Returns when an order submitted at `now` will execute.
   *
   * @example
   * calendar.nextExecution(new Date('2026-12-12T10:15:00Z')) // Saturday -> Monday 09:30 ET = 14:30Z
   */
  nextExecution(now: Date): ExecutionSchedule {
    const { timeZone } = this.hours;
    const local = DateTime.fromJSDate(now, { zone: timeZone });
    const warnings: OrderWarning[] = [];

    for (let offset = 0; offset <= MAX_LOOKAHEAD_DAYS; offset += 1) {
      const day = local.startOf('day').plus({ days: offset }); // calendar-day maths, DST-safe
      const session = this.sessionFor(day);
      if (!session) continue;

      let target: DateTime | undefined;
      if (
        offset === 0 &&
        local.toMillis() >= session.open.toMillis() &&
        local.toMillis() < session.close.toMillis()
      ) {
        target = local; // market is open right now
      } else if (offset === 0 && local.toMillis() < session.open.toMillis()) {
        target = session.open;
      } else if (offset > 0) {
        target = session.open;
      }
      if (!target) continue; // today's session already ended

      const outOfRange = [local, target].some((d) => this.isOutsideCoverage(d.toISODate() ?? ''));
      if (outOfRange) {
        warnings.push({
          code: WarningCode.CALENDAR_OUT_OF_RANGE,
          message: `Holiday data covers ${this.data.validFrom} to ${this.data.validThrough}; only weekends were excluded for this date.`,
        });
        this.log.warn(
          'nextExecution',
          'calendar does not cover this date; weekday-only rule applied',
          {
            validThrough: this.data.validThrough,
          },
        );
      }
      const immediate = target === local;
      this.log.debug('nextExecution', 'execution time decided', {
        immediate,
        executeAt: target.toUTC().toISO(),
      });
      return {
        executeAt: target.toJSDate(),
        executeAtMarketLocal: target.toISO() ?? '',
        marketTimeZone: timeZone,
        immediate,
        warnings,
      };
    }
    this.log.error('nextExecution', 'no trading day found within lookahead', {
      lookaheadDays: MAX_LOOKAHEAD_DAYS,
    });
    throw new AppError(ErrorCode.INTERNAL_ERROR);
  }

  /**
   * Reports how many days of holiday data remain, so startup can warn before the data expires.
   *
   * @example calendar.checkCoverage(new Date()) // { validThrough: '2027-03-08', daysRemaining: 90 }
   */
  checkCoverage(now: Date): CoverageStatus {
    const today = DateTime.fromJSDate(now, { zone: this.hours.timeZone }).startOf('day');
    const end = DateTime.fromISO(this.data.validThrough, { zone: this.hours.timeZone }).startOf(
      'day',
    );
    return {
      validThrough: this.data.validThrough,
      daysRemaining: Math.round(end.diff(today, 'days').days),
    };
  }

  /** Open and close of the session on `day`, or undefined when the market is closed all day. */
  private sessionFor(day: DateTime): { open: DateTime; close: DateTime } | undefined {
    if (day.weekday > 5) return undefined; // Luxon: 1 = Monday ... 7 = Sunday
    const exception = this.exceptions.get(day.toISODate() ?? '');
    if (exception?.type === 'CLOSED') return undefined;
    const closeText =
      exception?.type === 'EARLY_CLOSE' && exception.close ? exception.close : this.hours.close;
    const open = parseClock(this.hours.open);
    const close = parseClock(closeText);
    return {
      open: day.set({ hour: open.hour, minute: open.minute, second: 0, millisecond: 0 }),
      close: day.set({ hour: close.hour, minute: close.minute, second: 0, millisecond: 0 }),
    };
  }

  /** True when a `yyyy-MM-dd` date lies outside the static data's validity window. */
  private isOutsideCoverage(date: string): boolean {
    return date < this.data.validFrom || date > this.data.validThrough;
  }
}
