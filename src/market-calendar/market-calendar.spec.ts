import { WarningCode } from '../splitting/types';
import { CalendarData, NYSE_CALENDAR } from './calendar-data';
import { MarketCalendar } from './market-calendar';

const HOURS = { timeZone: 'America/New_York', open: '09:30', close: '16:00' };
/** A calendar with no exceptions and a wide window, for pure weekday / DST tests. */
const WIDE: CalendarData = { validFrom: '2020-01-01', validThrough: '2035-12-31', days: [] };

const nyse = new MarketCalendar(HOURS, NYSE_CALENDAR);
const plain = new MarketCalendar(HOURS, WIDE);

/** Executes and returns just the UTC instant as text. */
const at = (calendar: MarketCalendar, utc: string) => calendar.nextExecution(new Date(utc));

describe('MarketCalendar.nextExecution', () => {
  describe('weekends roll to Monday 09:30 New York time', () => {
    it('Saturday 10:15Z -> Monday 14:30Z (09:30 EST)', () => {
      const result = at(nyse, '2026-12-12T10:15:00Z');
      expect(result.executeAt.toISOString()).toBe('2026-12-14T14:30:00.000Z');
      expect(result.executeAtMarketLocal).toBe('2026-12-14T09:30:00.000-05:00');
      expect(result.marketTimeZone).toBe('America/New_York');
      expect(result.immediate).toBe(false);
    });

    it('Sunday evening in New York (Monday 03:00Z) is still Sunday there -> Monday 14:30Z', () => {
      expect(at(nyse, '2026-12-14T03:00:00Z').executeAt.toISOString()).toBe(
        '2026-12-14T14:30:00.000Z',
      );
    });
  });

  describe('weekday session boundaries (open inclusive, close exclusive)', () => {
    it('one second before the open -> same day at the open', () => {
      const result = at(nyse, '2026-12-14T14:29:59Z');
      expect(result.executeAt.toISOString()).toBe('2026-12-14T14:30:00.000Z');
      expect(result.immediate).toBe(false);
    });

    it('exactly at the open -> immediate', () => {
      const result = at(nyse, '2026-12-14T14:30:00Z');
      expect(result.immediate).toBe(true);
      expect(result.executeAt.toISOString()).toBe('2026-12-14T14:30:00.000Z');
    });

    it('during the session -> immediate, at the request instant', () => {
      const result = at(nyse, '2026-12-14T18:00:00.123Z');
      expect(result.immediate).toBe(true);
      expect(result.executeAt.toISOString()).toBe('2026-12-14T18:00:00.123Z');
    });

    it('one second before the close -> still immediate', () => {
      expect(at(nyse, '2026-12-11T20:59:59Z').immediate).toBe(true);
    });

    it('exactly at the close (Friday 16:00 ET) -> next Monday open', () => {
      const result = at(nyse, '2026-12-11T21:00:00Z');
      expect(result.immediate).toBe(false);
      expect(result.executeAt.toISOString()).toBe('2026-12-14T14:30:00.000Z');
    });

    it('after the close on a weekday -> next weekday open', () => {
      expect(at(nyse, '2026-12-15T22:00:00Z').executeAt.toISOString()).toBe(
        '2026-12-16T14:30:00.000Z',
      );
    });
  });

  describe('holidays and early closes from the static calendar', () => {
    it('Christmas Day (Fri 2026-12-25) is skipped -> Monday 12-28', () => {
      expect(at(nyse, '2026-12-25T15:00:00Z').executeAt.toISOString()).toBe(
        '2026-12-28T14:30:00.000Z',
      );
    });

    it('early close on Christmas Eve: 12:59 ET is open, 13:00 ET is already closed', () => {
      expect(at(nyse, '2026-12-24T17:59:00Z').immediate).toBe(true);
      const afterClose = at(nyse, '2026-12-24T18:00:00Z');
      expect(afterClose.immediate).toBe(false);
      expect(afterClose.executeAt.toISOString()).toBe('2026-12-28T14:30:00.000Z');
    });

    it("New Year's Day (Fri 2027-01-01) is skipped after a Thursday evening request -> Monday 01-04", () => {
      expect(at(nyse, '2026-12-31T22:00:00Z').executeAt.toISOString()).toBe(
        '2027-01-04T14:30:00.000Z',
      );
    });

    it('MLK Day (Mon 2027-01-18) is skipped -> Tuesday 01-19', () => {
      expect(at(nyse, '2027-01-16T12:00:00Z').executeAt.toISOString()).toBe(
        '2027-01-19T14:30:00.000Z',
      );
    });

    it("Presidents' Day (Mon 2027-02-15) is skipped -> Tuesday 02-16", () => {
      expect(at(nyse, '2027-02-13T12:00:00Z').executeAt.toISOString()).toBe(
        '2027-02-16T14:30:00.000Z',
      );
    });
  });

  describe('daylight saving time', () => {
    it('Monday after spring-forward (2027-03-15) opens at 09:30 EDT = 13:30Z', () => {
      const result = at(plain, '2027-03-13T12:00:00Z');
      expect(result.executeAt.toISOString()).toBe('2027-03-15T13:30:00.000Z');
      expect(result.executeAtMarketLocal).toBe('2027-03-15T09:30:00.000-04:00');
    });

    it('Monday after fall-back (2027-11-08) opens at 09:30 EST = 14:30Z', () => {
      expect(at(plain, '2027-11-06T12:00:00Z').executeAt.toISOString()).toBe(
        '2027-11-08T14:30:00.000Z',
      );
    });
  });

  describe('dates outside the static calendar', () => {
    it('still works (weekdays only) and attaches a CALENDAR_OUT_OF_RANGE warning', () => {
      const result = at(nyse, '2027-06-01T15:00:00Z');
      expect(result.immediate).toBe(true);
      expect(result.warnings).toEqual([
        expect.objectContaining({ code: WarningCode.CALENDAR_OUT_OF_RANGE }),
      ]);
    });

    it('has no warning inside the window', () => {
      expect(at(nyse, '2026-12-14T15:00:00Z').warnings).toEqual([]);
    });
  });

  it('gives up with an internal error if no trading day exists within the lookahead', () => {
    const everyDayClosed = new MarketCalendar(HOURS, {
      validFrom: '2026-12-01',
      validThrough: '2026-12-31',
      days: Array.from({ length: 15 }, (_, i) => ({
        date: `2026-12-${String(14 + i).padStart(2, '0')}`,
        name: 'closed',
        type: 'CLOSED' as const,
      })),
    });
    expect(() => at(everyDayClosed, '2026-12-14T03:00:00Z')).toThrow();
  });
});

describe('MarketCalendar.checkCoverage', () => {
  it('reports how many days of holiday data remain', () => {
    expect(nyse.checkCoverage(new Date('2027-03-01T15:00:00Z'))).toEqual({
      validThrough: '2027-03-08',
      daysRemaining: 7,
    });
  });

  it('goes negative once the data has expired', () => {
    expect(nyse.checkCoverage(new Date('2027-03-10T15:00:00Z')).daysRemaining).toBe(-2);
  });
});

describe('MarketCalendar data validation (fails at construction, i.e. at boot)', () => {
  const build = (data: Partial<CalendarData>) => () =>
    new MarketCalendar(HOURS, { ...WIDE, ...data });

  it('rejects an invalid date', () => {
    expect(build({ days: [{ date: '2026-13-45', name: 'x', type: 'CLOSED' }] })).toThrow(
      /invalid date/,
    );
  });

  it('rejects duplicate dates', () => {
    const day = { date: '2026-12-25', name: 'x', type: 'CLOSED' as const };
    expect(build({ days: [day, day] })).toThrow(/duplicate/);
  });

  it('rejects a date outside the validity window', () => {
    expect(
      build({
        validFrom: '2026-12-01',
        validThrough: '2026-12-31',
        days: [{ date: '2027-01-01', name: 'x', type: 'CLOSED' }],
      }),
    ).toThrow(/outside/);
  });

  it('rejects an early close that is not between open and close', () => {
    expect(
      build({ days: [{ date: '2026-12-24', name: 'x', type: 'EARLY_CLOSE', close: '17:00' }] }),
    ).toThrow(/early close/);
    expect(build({ days: [{ date: '2026-12-24', name: 'x', type: 'EARLY_CLOSE' }] })).toThrow(
      /early close/,
    );
  });

  it('rejects a window that ends before it starts', () => {
    expect(build({ validFrom: '2027-01-01', validThrough: '2026-01-01' })).toThrow(/validFrom/);
  });
});
