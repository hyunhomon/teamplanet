// A project period counted in whole weeks; 14 weeks is the usual length offered as a one-click fill.
// Dates are plain "YYYY-MM-DD" strings counted in UTC days, so no time zone can shift a day.
const DAY = 86_400_000;
const toDays = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
const fromDays = (days: number) => new Date(days * DAY).toISOString().slice(0, 10);

export const SEMESTER_WEEKS = 14;
export const MAX_WEEKS = 26;
/** End date (inclusive) of a period of `weeks` weeks that starts on `start`. */
export const endAfterWeeks = (start: string, weeks: number) => fromDays(toDays(start) + weeks * 7 - 1);

/** Whole weeks a period covers, rounded up (3.4 ~ 6.9 is 14주). */
export const periodWeeks = (start: string, end: string) => Math.ceil((toDays(end) - toDays(start) + 1) / 7);
