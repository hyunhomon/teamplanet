// Korean university semesters: 1학기 starts on 3월 2일, 2학기 on 9월 1일, and a term usually runs 16 weeks.
// Dates are plain "YYYY-MM-DD" strings counted in UTC days, so no time zone can shift a day.
const DAY = 86_400_000;
const toDays = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
const fromDays = (days: number) => new Date(days * DAY).toISOString().slice(0, 10);

export const SEMESTER_WEEKS = 16;
export const MAX_WEEKS = 26;

export type Semester = { year: number; term: 1 | 2; start: string; end: string };

/** End date (inclusive) of a period of `weeks` weeks that starts on `start`. */
export const endAfterWeeks = (start: string, weeks: number) => fromDays(toDays(start) + weeks * 7 - 1);

/** Whole weeks a period covers, rounded up (3.2 ~ 6.21 is 16주). */
export const periodWeeks = (start: string, end: string) => Math.ceil((toDays(end) - toDays(start) + 1) / 7);

/** A term opens on 3월 2일 or 9월 1일; one that falls on a weekend opens the following Monday. */
export function semester(year: number, term: 1 | 2): Semester {
  const days = toDays(term === 1 ? `${year}-03-02` : `${year}-09-01`);
  const weekday = new Date(days * DAY).getUTCDay();
  const start = fromDays(days + (weekday === 6 ? 2 : weekday === 0 ? 1 : 0));
  return { year, term, start, end: endAfterWeeks(start, SEMESTER_WEEKS) };
}

/** The term still running (or next to start) on `today`, and the one after it. */
export function semesterOptions(today: string): [Semester, Semester] {
  const year = +today.slice(0, 4);
  const terms = [semester(year - 1, 2), semester(year, 1), semester(year, 2), semester(year + 1, 1), semester(year + 1, 2)];
  const index = terms.findIndex(term => term.end >= today);
  return [terms[index]!, terms[index + 1]!];
}

/** The term a new period starts with: the running one while 8 or more weeks are left, otherwise the next. */
export function suggestedSemester(today: string): Semester {
  const [current, next] = semesterOptions(today);
  return current.start > today || toDays(current.end) - toDays(today) >= 56 ? current : next;
}
