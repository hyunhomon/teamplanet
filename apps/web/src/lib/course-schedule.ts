import { clockMinutes, courseScheduleSchema, courseScheduleWindow, weekdays, type CourseSchedule, type Weekday } from "@teamplanet/contracts";

/** #101: the weekly slot as the form edits it. No day picked means "not set" and saves as null. */
export type ScheduleDraft = { days: Weekday[]; startTime: string; endTime: string };

export const weekdayLabels: Record<Weekday, string> = { mon: "월", tue: "화", wed: "수", thu: "목", fri: "금", sat: "토", sun: "일" };

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** Every selectable time, 09:00 … 22:00 in 30-minute steps. */
export const scheduleTimes: string[] = [];
for (let at = clockMinutes(courseScheduleWindow.first); at <= clockMinutes(courseScheduleWindow.last); at += courseScheduleWindow.stepMinutes) scheduleTimes.push(clock(at));

export const emptyScheduleDraft = (): ScheduleDraft => ({ days: [], startTime: "09:00", endTime: "10:30" });
export const scheduleDraft = (schedule: CourseSchedule | null | undefined): ScheduleDraft => schedule ? { ...schedule, days: [...schedule.days] } : emptyScheduleDraft();

export function toggleDay(draft: ScheduleDraft, day: Weekday): ScheduleDraft {
  const days = draft.days.includes(day) ? draft.days.filter(item => item !== day) : [...draft.days, day];
  return { ...draft, days: weekdays.filter(item => days.includes(item)) };
}

/** The same rule the API enforces; a message instead of a schedule when it would be refused. */
export function readScheduleDraft(draft: ScheduleDraft): { schedule: CourseSchedule | null } | { error: string } {
  if (!draft.days.length) return { schedule: null };
  const parsed = courseScheduleSchema.safeParse(draft);
  return parsed.success ? { schedule: parsed.data } : { error: "수업 시간은 09:00~22:00 안에서 시작보다 늦게 끝나야 합니다." };
}

export function scheduleText(schedule: CourseSchedule | null | undefined) {
  if (!schedule) return "요일·시간 미설정";
  return `${schedule.days.map(day => weekdayLabels[day]).join("·")} ${schedule.startTime}–${schedule.endTime}`;
}

/** Moving the start past the end pushes the end along (90 minutes, never past 22:00), so the pair never goes invalid. */
export function withStartTime(draft: ScheduleDraft, startTime: string): ScheduleDraft {
  const start = clockMinutes(startTime);
  if (clockMinutes(draft.endTime) > start) return { ...draft, startTime };
  return { ...draft, startTime, endTime: clock(Math.min(start + 90, clockMinutes(courseScheduleWindow.last))) };
}

/** "1시간 30분", "2시간", "30분". */
export function durationText(minutes: number) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours ? `${hours}시간` : "", rest ? `${rest}분` : ""].filter(Boolean).join(" ");
}
