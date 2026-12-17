import { describe, expect, test } from "bun:test";
import { endAfterWeeks, periodWeeks, semester, semesterOptions, suggestedSemester } from "../apps/web/src/lib/semester";

describe("semester presets", () => {
  test("1학기 opens on 3월 2일 and 2학기 on 9월 1일, for 16 weeks", () => {
    expect(semester(2027, 1)).toEqual({ year: 2027, term: 1, start: "2027-03-02", end: "2027-06-21" });
    expect(semester(2026, 2)).toEqual({ year: 2026, term: 2, start: "2026-09-01", end: "2026-12-21" });
    expect(periodWeeks("2027-03-02", "2027-06-21")).toBe(16);
  });
  test("a weekend opening moves to Monday", () => {
    expect(semester(2025, 1).start).toBe("2025-03-03"); // 3.2 is a Sunday
    expect(semester(2029, 2).start).toBe("2029-09-03"); // 9.1 is a Saturday
  });
  test("offers the running term and the next one", () => {
    expect(semesterOptions("2026-12-17").map(term => `${term.year}-${term.term}`)).toEqual(["2026-2", "2027-1"]);
    expect(semesterOptions("2027-01-10").map(term => `${term.year}-${term.term}`)).toEqual(["2027-1", "2027-2"]);
    expect(semesterOptions("2027-07-01").map(term => `${term.year}-${term.term}`)).toEqual(["2027-2", "2028-1"]);
  });
  test("suggests the next term once fewer than 8 weeks are left", () => {
    expect(suggestedSemester("2026-12-17").start).toBe("2027-03-02");
    expect(suggestedSemester("2027-03-20").start).toBe("2027-03-02");
    expect(endAfterWeeks("2027-03-02", 15)).toBe("2027-06-14");
  });
});
