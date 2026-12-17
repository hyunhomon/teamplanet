import { expect, test } from "bun:test";
import { durationText, readScheduleDraft, scheduleText, scheduleTimes, toggleDay, withStartTime } from "../apps/web/src/lib/course-schedule";

// #101: the form offers only what the API accepts and keeps "no day picked" as unset.
test("selectable times run 09:00–22:00 in 30-minute steps", () => {
  expect(scheduleTimes[0]).toBe("09:00");
  expect(scheduleTimes.at(-1)).toBe("22:00");
  expect(scheduleTimes).toHaveLength(27);
});

test("days toggle in weekday order; no day means unset", () => {
  const draft = toggleDay(toggleDay({ days: [], startTime: "10:30", endTime: "12:00" }, "wed"), "mon");
  expect(draft.days).toEqual(["mon", "wed"]);
  expect(readScheduleDraft(draft)).toEqual({ schedule: { days: ["mon", "wed"], startTime: "10:30", endTime: "12:00" } });
  expect(readScheduleDraft({ ...draft, days: [] })).toEqual({ schedule: null });
  expect(readScheduleDraft(toggleDay(draft, "mon"))).toEqual({ schedule: { days: ["wed"], startTime: "10:30", endTime: "12:00" } });
});

test("a reversed or empty slot is refused before it is sent", () => {
  expect(readScheduleDraft({ days: ["tue"], startTime: "12:00", endTime: "12:00" })).toHaveProperty("error");
  expect(readScheduleDraft({ days: ["tue"], startTime: "13:00", endTime: "12:00" })).toHaveProperty("error");
});

test("summary text reads like the timetable", () => {
  expect(scheduleText({ days: ["mon", "wed"], startTime: "10:30", endTime: "12:00" })).toBe("월·수 10:30–12:00");
  expect(scheduleText(null)).toBe("요일·시간 미설정");
});

test("moving the start past the end pushes the end along, never past 22:00", () => {
  const draft = { days: ["tue" as const], startTime: "09:00", endTime: "10:30" };
  expect(withStartTime(draft, "10:00")).toEqual({ ...draft, startTime: "10:00" });
  expect(withStartTime(draft, "15:00")).toEqual({ ...draft, startTime: "15:00", endTime: "16:30" });
  expect(withStartTime(draft, "21:30")).toEqual({ ...draft, startTime: "21:30", endTime: "22:00" });
});

test("class length reads in hours and minutes", () => {
  expect(durationText(30)).toBe("30분");
  expect(durationText(90)).toBe("1시간 30분");
  expect(durationText(180)).toBe("3시간");
});
