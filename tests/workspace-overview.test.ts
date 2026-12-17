import { expect, test } from "bun:test";
import { consent, course, student, team, workspace } from "@teamplanet/contracts/fixtures";
import { courseProgress, readWorkspaceOverview, WorkspaceOverviewSessionExpired } from "../apps/web/src/lib/workspace-overview";

const { createdAt, ...identity } = workspace;
const connected = { status: "connected", workspace: { ...identity, name: "합성 Slack", installedAt: createdAt }, missingScopes: [] };
const pilot = {
  courseId: course.response.id, professorEmail: "professor-a@example.invalid", startsAt: "2026-09-01T00:00:00.000Z",
  consentVersion: consent.response.version, endsAt: "2026-12-20T14:59:59.000Z", policyApproved: true,
};

test("the home page reads every owned course with its students, consents and period from uncached routes", async () => {
  const signal = new AbortController().signal;
  const base = `courses/${course.response.id}`;
  const payloads = new Map<string, unknown>([
    ["/v1/courses", course.list],
    ["/v1/teams", team.list],
    ["/v1/slack/connection", connected],
    [`/v1/${base}/students`, student.list],
    [`/v1/${base}/consents`, { consents: [] }],
    [`/v1/${base}/pilot`, pilot],
  ]);
  const paths: string[] = [];
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", signal });
    expect(init?.method ?? "GET").toBe("GET");
    paths.push(String(url));
    return Response.json(payloads.get(String(url)));
  };

  expect(await readWorkspaceOverview(signal, fetcher as typeof fetch)).toEqual({
    slackStatus: "connected",
    courses: [{
      id: course.response.id, name: course.response.name, teamCount: 1, studentCount: 1, endsAt: pilot.endsAt,
      progress: { stage: 2, next: { text: "동의를 기다리는 학생이 1명 있어요", action: "학생 동의", view: "participants", hash: "#participants-title" } },
    }],
  });
  expect(paths.sort()).toEqual([...payloads.keys()].sort());
});

test("a failed course list is distinct from an empty one, and a failed detail hides only that course's progress", async () => {
  const empty = async (url: string | URL | Request) => url === "/v1/courses" ? Response.json({ courses: [] }) : new Response(null, { status: 503 });
  expect(await readWorkspaceOverview(new AbortController().signal, empty as typeof fetch)).toEqual({ slackStatus: null, courses: [] });

  const down = async (_url: string | URL | Request) => new Response(null, { status: 503 });
  expect(await readWorkspaceOverview(new AbortController().signal, down as typeof fetch)).toEqual({ slackStatus: null, courses: null });

  const partial = async (url: string | URL | Request) => {
    if (url === "/v1/courses") return Response.json(course.list);
    if (url === "/v1/teams") return Response.json(team.list);
    if (url === "/v1/slack/connection") return Response.json(connected);
    if (String(url).endsWith("/pilot")) return Response.json({ ...pilot, courseId: "course_00000000-0000-4000-8000-000000000002" });
    return Response.json(String(url).endsWith("/students") ? student.list : { consents: [] });
  };
  const [only] = (await readWorkspaceOverview(new AbortController().signal, partial as typeof fetch)).courses!;
  expect(only).toMatchObject({ studentCount: 1, endsAt: null, progress: null });
});

test("an unauthorized read signs the professor out instead of showing partial data", async () => {
  const fetcher = async (url: string | URL | Request) => String(url).endsWith("/consents")
    ? new Response(null, { status: 401 })
    : Response.json(url === "/v1/courses" ? course.list : url === "/v1/teams" ? team.list : url === "/v1/slack/connection" ? connected : String(url).endsWith("/pilot") ? pilot : student.list);

  await expect(readWorkspaceOverview(new AbortController().signal, fetcher as typeof fetch)).rejects.toThrow(WorkspaceOverviewSessionExpired);
});

test("a course moves through Slack·팀, 학생 등록, 동의, 수집, 분석 with one next step each", () => {
  const facts = {
    slackStatus: "connected" as const,
    teams: [{ collectionStatus: "active" as const }, { collectionStatus: "inactive" as const }],
    students: [{ id: "a" }, { id: "b" }],
    consents: [
      { studentId: "a", status: "granted" as const, version: "v2" },
      { studentId: "b", status: "granted" as const, version: "v1" },
    ],
    pilot: { consentVersion: "v2" },
  };
  const stage = (overrides: Partial<typeof facts> | Record<string, unknown>) => courseProgress({ ...facts, ...overrides } as typeof facts);

  expect(stage({ slackStatus: null })).toBeNull();
  expect(stage({ slackStatus: "not_connected" })).toMatchObject({ stage: 0, next: { view: "setup", hash: "#slack-setup-title" } });
  expect(stage({ slackStatus: "revoked" })).toMatchObject({ stage: 0, next: { text: "Slack 연결 권한을 다시 확인해 주세요" } });
  expect(stage({ teams: [] })).toMatchObject({ stage: 0, next: { action: "팀 만들기", hash: "#team-setup-title" } });
  expect(stage({ students: [] })).toMatchObject({ stage: 1, next: { view: "students" } });
  // A consent on an older form version does not count, and nothing counts before a version is set.
  expect(stage({})).toMatchObject({ stage: 2, next: { text: "동의를 기다리는 학생이 1명 있어요" } });
  expect(stage({ pilot: { consentVersion: null } })).toMatchObject({ stage: 2, next: { text: "동의를 기다리는 학생이 2명 있어요" } });
  const allGranted = { consents: facts.students.map(s => ({ studentId: s.id, status: "granted", version: "v2" })) };
  expect(stage(allGranted)).toMatchObject({ stage: 3, next: { text: "수집을 시작하지 않은 팀이 1개 있어요", hash: "#activate-title" } });
  expect(stage({ ...allGranted, teams: [{ collectionStatus: "active" }] })).toMatchObject({ stage: 4, next: { view: "analysis" } });
});
