import { expect, test } from "bun:test";
import { addDays, shortDate, spanDays } from "../apps/web/src/components/DateRangeCalendar";

test("calendar dates cross month and year ends and count both ends of the range", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  expect(spanDays("2026-12-19", "2027-01-01")).toBe(14);
  expect(spanDays("2026-12-10", "2026-12-10")).toBe(1);
  expect(shortDate("2026-12-19")).toBe("12.19 토");
  expect(shortDate("2027-01-01")).toBe("1.1 금");
});
