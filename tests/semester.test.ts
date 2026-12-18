import { expect, test } from "bun:test";
import { endAfterWeeks, periodWeeks } from "../apps/web/src/lib/semester";

test("a project period is counted in whole weeks", () => {
  expect(periodWeeks("2027-03-02", "2027-06-07")).toBe(14);
  expect(endAfterWeeks("2027-03-02", 13)).toBe("2027-05-31");
});
