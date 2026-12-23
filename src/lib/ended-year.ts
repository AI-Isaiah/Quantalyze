/**
 * A year-to-date figure covers the calendar year of the record's LAST day. This is that year ("2026")
 * once it is over in UTC, else null. A label must then name the year: on 1 January, before the new
 * year's first return, the figure is still the whole previous year.
 */
export function endedYear(lastDay: string | null | undefined, now: Date = new Date()): string | null {
  const year = /^\d{4}(?=-)/.exec(lastDay ?? "")?.[0];
  return year !== undefined && Number(year) < now.getUTCFullYear() ? year : null;
}
