/**
 * Delivery dates belong to the dairy's calendar (IST), not to the timezone the
 * admin's computer happens to be set to, and never to UTC, which is still on
 * the previous day until 5:30 AM IST.
 */
export const DAIRY_TIMEZONE = 'Asia/Kolkata';

/** YYYY-MM-DD in IST, `offsetDays` away from today. */
export function dairyDate(offsetDays = 0) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: DAIRY_TIMEZONE });
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

/** First day of the month `offsetDays` from today, as a local Date for calendar grids. */
export function dairyMonth(offsetDays = 0) {
  const [year, month] = dairyDate(offsetDays).split('-').map(Number);
  return new Date(year, month - 1, 1);
}

/** "Sat, 26 Dec" for a YYYY-MM-DD date. */
export function shortDay(isoDate) {
  if (!isoDate) return '';
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short',
  });
}
