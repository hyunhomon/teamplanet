import { describe, expect, test } from "bun:test";
import { endAfterWeeks, periodWeeks, semester, semesterOptions, suggestedSemester } from "../apps/web/src/lib/semester";

describe("semester presets", () => {
  test("1학기 opens on 3월 2일 and 2학기 on 9월 1일, for 14 weeks", () => {
    expect(semester(2027, 1)).toEqual({ year: 2027, term: 1, start: "2027-03-02", end: "2027-06-07" });
    expect(semester(2026, 2)).toEqual({ year: 2026, term: 2, start: "2026-09-01", end: "2026-12-07" });
    expect(periodWeeks("2027-03-02", "2027-06-07")).toBe(14);
  });
  test("a weekend opening moves to Monday", () => {
    expect(semester(2025, 1).start).toBe("2025-03-03"); // 3.2 is a Sunday
    expect(semester(2029, 2).start).toBe("2029-09-03"); // 9.1 is a Saturday
  });
  test("a course starts on its first class day from the opening, then runs 14 weeks", () => {
    // 2027.3.2 is a Tuesday: a 수요일 class starts 3.3 and its 14th 수요일 is 6.2.
    expect(semester(2027, 1, ["wed"])).toEqual({ year: 2027, term: 1, start: "2027-03-03", end: "2027-06-08" });
    // A 월·목 class starts on the first of them, 목 3.4, not the following 월.
    expect(semester(2027, 1, ["mon", "thu"]).start).toBe("2027-03-04");
    // An opening that is itself a class day starts that day.
    expect(semester(2027, 1, ["tue"]).start).toBe("2027-03-02");
    expect(semesterOptions("2027-01-10", ["wed"])[0].start).toBe("2027-03-03");
  });
  test("offers the running term and the next one", () => {
    expect(semesterOptions("2026-12-17").map(term => `${term.year}-${term.term}`)).toEqual(["2027-1", "2027-2"]);
    expect(semesterOptions("2027-01-10").map(term => `${term.year}-${term.term}`)).toEqual(["2027-1", "2027-2"]);
    expect(semesterOptions("2027-07-01").map(term => `${term.year}-${term.term}`)).toEqual(["2027-2", "2028-1"]);
  });
  test("suggests the next term once fewer than 7 weeks are left", () => {
    expect(suggestedSemester("2026-12-17").start).toBe("2027-03-02");
    expect(suggestedSemester("2027-03-20").start).toBe("2027-03-02");
    expect(suggestedSemester("2027-04-25").start).toBe("2027-09-01");
    expect(endAfterWeeks("2027-03-02", 13)).toBe("2027-05-31");
  });
});
