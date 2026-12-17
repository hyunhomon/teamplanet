import {
  consentListResponseSchema, courseListResponseSchema, coursePilotResponseSchema, slackConnectionSchema,
  studentListResponseSchema, teamListResponseSchema,
  type Consent, type CoursePilotResponse, type SlackConnection, type Student, type Team,
} from "@teamplanet/contracts";
import type { WorkspaceView } from "./setup";

export class WorkspaceOverviewSessionExpired extends Error {}

/** The five steps a course goes through, in order. The home page shows where each course is. */
export const courseStages = ["Slack·팀", "학생 등록", "동의", "수집", "분석"] as const;

export type CourseNextStep = { text: string; action: string; view: WorkspaceView; hash?: string };
export type CourseProgress = { stage: number; next: CourseNextStep };

export type OverviewCourse = {
  id: string;
  name: string;
  teamCount: number | null;
  /** null when the course detail could not be read; the card then says so. */
  studentCount: number | null;
  endsAt: string | null;
  progress: CourseProgress | null;
};

export type WorkspaceOverviewData = {
  slackStatus: SlackConnection["status"] | null;
  /** null when the course list itself could not be read. */
  courses: OverviewCourse[] | null;
};

type CourseFacts = {
  slackStatus: SlackConnection["status"] | null;
  teams: Pick<Team, "collectionStatus">[];
  students: Pick<Student, "id">[];
  consents: Pick<Consent, "studentId" | "status" | "version">[];
  pilot: Pick<CoursePilotResponse, "consentVersion"> | null;
};

/**
 * Where a course stands and the one thing to do next. Consent counts the same way the
 * participants view does: a granted consent on the course's current form version.
 */
export function courseProgress({ slackStatus, teams, students, consents, pilot }: CourseFacts): CourseProgress | null {
  if (slackStatus === null) return null;
  if (slackStatus !== "connected") return { stage: 0, next: {
    text: slackStatus === "not_connected" ? "Slack 워크스페이스를 연결해 주세요" : "Slack 연결 권한을 다시 확인해 주세요",
    action: "Slack 연결", view: "setup", hash: "#slack-setup-title",
  } };
  if (!teams.length) return { stage: 0, next: { text: "팀과 Slack 채널을 만들어 주세요", action: "팀 만들기", view: "setup", hash: "#team-setup-title" } };
  if (!students.length) return { stage: 1, next: { text: "학생을 등록해 주세요", action: "학생 관리", view: "students", hash: "#students-title" } };
  const version = pilot?.consentVersion ?? null;
  const waiting = students.filter(student => !consents.some(c => c.studentId === student.id && c.status === "granted" && version !== null && c.version === version)).length;
  if (waiting) return { stage: 2, next: { text: `동의를 기다리는 학생이 ${waiting}명 있어요`, action: "학생 동의", view: "participants", hash: "#participants-title" } };
  const idle = teams.filter(team => team.collectionStatus !== "active").length;
  if (idle) return { stage: 3, next: { text: `수집을 시작하지 않은 팀이 ${idle}개 있어요`, action: "수집 시작", view: "participants", hash: "#activate-title" } };
  return { stage: 4, next: { text: "팀 대화를 분석할 수 있어요", action: "팀 분석", view: "analysis" } };
}

export async function readWorkspaceOverview(signal: AbortSignal, fetcher = fetch): Promise<WorkspaceOverviewData> {
  async function read<T>(path: string, schema: { parse(value: unknown): T }): Promise<T | null> {
    try {
      const response = await fetcher(`/v1/${path}`, { signal, credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
      if (response.status === 401) throw new WorkspaceOverviewSessionExpired();
      return response.ok ? schema.parse(await response.json()) : null;
    } catch (error) {
      if (error instanceof WorkspaceOverviewSessionExpired) throw error;
      return null;
    }
  }

  const [courseList, teamList, slack] = await Promise.all([
    read("courses", courseListResponseSchema),
    read("teams", teamListResponseSchema),
    read("slack/connection", slackConnectionSchema),
  ]);
  const slackStatus = slack?.status ?? null;
  if (!courseList) return { slackStatus, courses: null };

  const courses = await Promise.all(courseList.courses.map(async (course): Promise<OverviewCourse> => {
    const teams = teamList ? teamList.teams.filter(team => team.courseId === course.id) : null;
    const [studentList, consentList, pilotResponse] = await Promise.all([
      read(`courses/${course.id}/students`, studentListResponseSchema),
      read(`courses/${course.id}/consents`, consentListResponseSchema),
      read(`courses/${course.id}/pilot`, coursePilotResponseSchema),
    ]);
    // A response for another course is treated like a failed read rather than shown.
    const students = studentList?.students.every(s => s.courseId === course.id) ? studentList.students : null;
    const consents = consentList?.consents.every(c => c.courseId === course.id) ? consentList.consents : null;
    const pilot = pilotResponse?.courseId === course.id ? pilotResponse : null;
    return {
      id: course.id, name: course.name, teamCount: teams?.length ?? null, studentCount: students?.length ?? null, endsAt: pilot?.endsAt ?? null,
      progress: teams && students && consents && pilot ? courseProgress({ slackStatus, teams, students, consents, pilot }) : null,
    };
  }));
  return { slackStatus, courses };
}
