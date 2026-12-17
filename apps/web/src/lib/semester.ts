// Korean university semesters: 1학기 opens on 3월 2일, 2학기 on 9월 1일, and a course usually runs 14 weeks.
// A course starts on its first class day of the opening week (a 수요일 class starts on the first 수요일 from 3.2).
// Dates are plain "YYYY-MM-DD" strings counted in UTC days, so no time zone can shift a day.
const DAY = 86_400_000;
const toDays = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
const fromDays = (days: number) => new Date(days * DAY).toISOString().slice(0, 10);
const weekdayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export type ClassDay = (typeof weekdayNames)[number];
export const SEMESTER_WEEKS = 14;
export const MAX_WEEKS = 26;

export type Semester = { year: number; term: 1 | 2; start: string; end: string };

/** End date (inclusive) of a period of `weeks` weeks that starts on `start`. */
export const endAfterWeeks = (start: string, weeks: number) => fromDays(toDays(start) + weeks * 7 - 1);

/** Whole weeks a period covers, rounded up (3.4 ~ 6.9 is 14주). */
export const periodWeeks = (start: string, end: string) => Math.ceil((toDays(end) - toDays(start) + 1) / 7);

/**
 * A term opens on 3월 2일 or 9월 1일. With class days, the course starts on the first of them from that date;
 * without, a weekend opening moves to the following Monday.
 */
export function semester(year: number, term: 1 | 2, classDays: readonly ClassDay[] = []): Semester {
  const opening = toDays(term === 1 ? `${year}-03-02` : `${year}-09-01`);
  const weekday = (days: number) => weekdayNames[new Date(days * DAY).getUTCDay()]!;
  let days = opening;
  if (classDays.length) while (!classDays.includes(weekday(days))) days++;
  else while (weekday(days) === "sat" || weekday(days) === "sun") days++;
  const start = fromDays(days);
  return { year, term, start, end: endAfterWeeks(start, SEMESTER_WEEKS) };
}

/** The term still running (or next to start) on `today`, and the one after it. */
export function semesterOptions(today: string, classDays: readonly ClassDay[] = []): [Semester, Semester] {
  const year = +today.slice(0, 4);
  const terms = ([[year - 1, 2], [year, 1], [year, 2], [year + 1, 1], [year + 1, 2]] as const)
    .map(([y, term]) => semester(y, term, classDays));
  const index = terms.findIndex(term => term.end >= today);
  return [terms[index]!, terms[index + 1]!];
}

/** The term a new period starts with: the running one while 7 or more weeks are left, otherwise the next. */
export function suggestedSemester(today: string, classDays: readonly ClassDay[] = []): Semester {
  const [current, next] = semesterOptions(today, classDays);
  return current.start > today || toDays(current.end) - toDays(today) >= 49 ? current : next;
}
