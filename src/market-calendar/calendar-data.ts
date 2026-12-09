/** One non-standard trading day (a holiday or an early close). */
export interface CalendarDay {
  /** Calendar date in the market's own time zone, `yyyy-MM-dd`. */
  date: string;
  name: string;
  type: 'CLOSED' | 'EARLY_CLOSE';
  /** Closing time `HH:mm` (market time), required for EARLY_CLOSE. */
  close?: string;
}

/** Static calendar: only the EXCEPTIONS are listed. Weekends are computed, never listed. */
export interface CalendarData {
  /** First date the data covers. Dates outside the window fall back to weekday-only rules. */
  validFrom: string;
  /** Last date the data covers. */
  validThrough: string;
  days: CalendarDay[];
}

/**
 * NYSE exceptions for the three months after this PoC was written.
 *
 * IMPORTANT: static data goes stale. Verify against the official NYSE holiday schedule before
 * relying on it, and extend `validThrough` regularly. Outside the window the service still works
 * (weekends only) but attaches a CALENDAR_OUT_OF_RANGE warning to each order.
 * In production this data would come from a maintained exchange-calendar feed.
 */
export const NYSE_CALENDAR: CalendarData = {
  validFrom: '2026-12-08',
  validThrough: '2027-03-08',
  days: [
    {
      date: '2026-12-24',
      name: 'Christmas Eve (early close)',
      type: 'EARLY_CLOSE',
      close: '13:00',
    },
    { date: '2026-12-25', name: 'Christmas Day', type: 'CLOSED' },
    { date: '2027-01-01', name: "New Year's Day", type: 'CLOSED' },
    { date: '2027-01-18', name: 'Martin Luther King Jr. Day', type: 'CLOSED' },
    { date: '2027-02-15', name: "Washington's Birthday (Presidents' Day)", type: 'CLOSED' },
  ],
};
