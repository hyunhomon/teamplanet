import {
  apiErrorSchema, courseIdSchema, teamIdSchema, slackInstallOutcomeSchema,
  slackConnectionSchema, courseListResponseSchema, teamListResponseSchema,
  studentListResponseSchema, teamMemberListResponseSchema, consentListResponseSchema,
  coursePilotResponseSchema, teamMembershipSchema, collectionStatusResponseSchema, courseRubricResponseSchema,
  runIdSchema, slackUserListResponseSchema, studentSchema, teamSchema, courseSchema, teamMemberSchema, createStudentSchema,
  consentSchema, deleteCourseResponseSchema, deleteStudentResponseSchema, deleteTeamResponseSchema, removeTeamMemberResponseSchema, studentSlackLinkSchema,
  type SlackConnection, type SlackUser, type Course, type CourseSchedule, type Team, type Student, type TeamMember,
  type Consent, type CoursePilotResponse, type TeamMembership, type CollectionStatusResponse, type CourseRubricResponse,
} from "@teamplanet/contracts";

export type Schema<T> = { safeParse(data: unknown): { success: true; data: T } | { success: false } };

const workspaceViews = ["overview", "setup", "students", "participants", "analysis", "inquiries"] as const;
export type WorkspaceView = typeof workspaceViews[number];
const workspaceAnchors = new Set(["#main-content", "#new-course", "#slack-setup-title", "#course-setup-title", "#team-setup-title", "#rubric-title", "#students-title", "#matching-title", "#slack-links-title", "#participants-title", "#activate-title", "#prof-inquiries-title"]);

export function workspaceFragment(hash: string) {
  return workspaceAnchors.has(hash) ? hash : "";
}

type WorkspaceSelection = {
  courseId?: string;
  teamId?: string;
  runId?: string;
  outcome?: string | null;
};

export function workspaceHref(view: WorkspaceView, { courseId, teamId, runId, outcome }: WorkspaceSelection = {}) {
  const params = new URLSearchParams();
  if (view !== "overview" || courseId || teamId) params.set("view", view);
  if (courseId) params.set("course", courseId);
  if (teamId) params.set("team", teamId);
  if (view === "setup" && outcome) params.set("slack", outcome);
  if (view === "analysis" && runId) params.set("run", runId);
  return `/workspace${params.size ? `?${params}` : ""}`;
}

export function setupLocation(search: string) {
  const params = new URLSearchParams(search);
  const course = courseIdSchema.safeParse(params.get("course"));
  const team = teamIdSchema.safeParse(params.get("team"));
  const outcome = slackInstallOutcomeSchema.safeParse(params.get("slack"));
  const run = runIdSchema.safeParse(params.get("run"));
  const requestedView = workspaceViews.find(view => view === params.get("view"));
  // OAuth callbacks and bookmarked course/team URLs predate the workspace menu.
  const view = requestedView ?? (outcome.success || course.success || team.success ? "setup" : "overview");
  const selection = {
    courseId: course.success ? course.data : "",
    teamId: team.success ? team.data : "",
    outcome: outcome.success && view === "setup" ? outcome.data : null,
    runId: run.success && view === "analysis" ? run.data : "",
  };
  return { ...selection, view, search: workspaceHref(view, selection).slice("/workspace".length) };
}

export const oauthMessages = {
  installed: "Slack 설치 응답을 받았습니다. 아래에서 실제 연결 상태를 확인하세요.",
  reinstalled: "Slack 재설치 응답을 받았습니다. 아래에서 권한과 연결 상태를 확인하세요.",
  cancelled: "Slack 연결을 취소했습니다. 준비되면 다시 연결하세요.",
  insufficient_scope: "Slack 권한이 부족합니다. 필요한 권한을 허용해 다시 설치하세요.",
  invalid_state: "연결 요청이 만료되었거나 확인되지 않았습니다. 연결을 다시 시작하세요.",
  workspace_mismatch: "이미 연결된 워크스페이스를 다시 설치하거나, 다른 계정에 연결되지 않은 워크스페이스를 선택하세요.",
  failed: "Slack 연결을 완료하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
} as const;

export type SetupState = {
  busy: boolean; error: string; notice: string; retryAt: number;
  connection: SlackConnection | null; courses: Course[]; teams: Team[];
  courseId: string; teamId: string; students: Student[]; members: TeamMember[];
  consents: Consent[]; pilot: CoursePilotResponse | null;
  rubric: CourseRubricResponse | null;
  membership: TeamMembership | null; collection: CollectionStatusResponse | null;
  /** Members of every team in the course: a student linked to another team is not offered to this one. */
  courseMembers: TeamMember[];
  /** Participants view only: consent and channel membership of every team, since consent is managed for the whole course. */
  courseConsents: Consent[]; courseMemberships: TeamMembership[];
  /** Loaded only where students are linked to Slack accounts; null elsewhere or when Slack is unavailable. */
  slackUsers: SlackUser[] | null;
};
const detail = { students: [] as Student[], members: [] as TeamMember[], consents: [] as Consent[],
  pilot: null, membership: null, collection: null, rubric: null, courseMembers: [] as TeamMember[], slackUsers: null,
  courseConsents: [] as Consent[], courseMemberships: [] as TeamMembership[] };
const errorMessages: Record<string, string> = {
  UNAUTHENTICATED: "세션이 만료되었습니다. 다시 로그인해 주세요.",
  FORBIDDEN: "요청을 허용할 수 없습니다. 페이지를 새로고침하고 다시 시도하세요.",
  NOT_FOUND: "설정 기능이 준비되지 않았거나 접근할 수 없는 수업·팀입니다. 다시 조회하세요.",
  VALIDATION_ERROR: "입력 형식을 확인하세요. 수업 종료일은 미래 시각이어야 합니다.",
  CONFLICT: "이미 등록됐거나 그사이 바뀐 항목입니다. 다시 조회해 확인하세요.",
  STUDENT_IN_USE: "동의·문의·분석 기록이 있는 학생은 삭제할 수 없습니다.",
  COURSE_IN_USE: "학생·팀·등록·동의·문의 기록이 있는 수업은 삭제할 수 없습니다.",
  RATE_LIMITED: "요청이 많습니다. 대기 시간이 지난 뒤 다시 시도하세요.",
  POLICY_NOT_APPROVED: "수업 기간을 먼저 저장하세요.",
  CONSENT_REQUIRED: "참가자 전원의 동의서가 필요합니다.",
  CHANNEL_MEMBERSHIP_REQUIRED: "봇·학생의 공식 채널 참여와 미매핑 참가자를 확인하세요.",
  SLACK_UNAVAILABLE: "Slack 상태를 확인하지 못했습니다. 연결과 권한을 확인한 후 다시 조회하세요.",
};
export class SetupFailure extends Error {
  constructor(readonly code: string, readonly retryAt = 0) {
    super(errorMessages[code] ?? "설정 상태를 확인하지 못했습니다. 다시 조회하세요.");
  }
}

export class SetupController {
  private state: SetupState;
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;
  private revision = 0;
  private withSlackUsers: boolean;
  private participants: boolean;
  constructor(private signedOut: () => void, private fetcher: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch> = fetch,
    selection = { courseId: "", teamId: "" }, private clock = Date.now, view: "setup" | "students" | "participants" | "inquiries" | boolean = false) {
    // Slack names are needed wherever students are placed (course management) or consented (participants).
    this.withSlackUsers = view === true || view === "students" || view === "participants";
    this.participants = view === true || view === "participants" || view === "students";
    this.state = { busy: false, error: "", notice: "", retryAt: 0, connection: null, courses: [], teams: [], ...selection, ...detail };
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(patch: Partial<SetupState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); }
  dispose() { this.revision++; this.abort?.abort(); }

  private async request<T>(path: string, schema: Schema<T>, signal: AbortSignal, method = "GET", body?: unknown): Promise<T> {
    const fetcher = this.fetcher;
    const response = await fetcher(`/v1/${path}`, { method, signal, credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = apiErrorSchema.safeParse(data);
      const retry = response.headers.get("Retry-After");
      const headerAt = retry && /^\d+$/.test(retry) ? this.clock() + Number(retry) * 1000 : Date.parse(retry ?? "") || 0;
      throw new SetupFailure(parsed.success ? parsed.data.error.code : response.status === 401 ? "UNAUTHENTICATED" : "UNAVAILABLE",
        Math.max(headerAt, this.clock() + (parsed.success ? parsed.data.error.retryAfterSeconds ?? 0 : 0) * 1000));
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new SetupFailure("INVALID_RESPONSE");
    return parsed.data;
  }

  private async read(signal: AbortSignal): Promise<Partial<SetupState>> {
    const [connection, courseList, teamList] = await Promise.all([
      this.request("slack/connection", slackConnectionSchema, signal),
      this.request("courses", courseListResponseSchema, signal), this.request("teams", teamListResponseSchema, signal),
    ]);
    const courseId = courseList.courses.some(c => c.id === this.state.courseId) ? this.state.courseId : "";
    const teams = teamList.teams.filter(t => t.courseId === courseId);
    const teamId = teams.some(t => t.id === this.state.teamId) ? this.state.teamId : teams[0]?.id ?? "";
    const common = { ...detail, connection, courses: courseList.courses, teams, courseId, teamId };
    if (!courseId) return common;
    const [students, pilot, rubric, courseConsentList] = await Promise.all([
      this.request(`courses/${courseId}/students`, studentListResponseSchema, signal),
      this.request(`courses/${courseId}/pilot`, coursePilotResponseSchema, signal),
      this.request(`courses/${courseId}/rubric`, courseRubricResponseSchema, signal),
      this.request(`courses/${courseId}/consents`, consentListResponseSchema, signal),
    ]);
    if (pilot.courseId !== courseId || rubric.courseId !== courseId || students.students.some(s => s.courseId !== courseId)) throw new SetupFailure("INVALID_RESPONSE");
    const [memberLists, slackUsers] = await Promise.all([
      Promise.all(teams.map(team => this.request(`teams/${team.id}/members`, teamMemberListResponseSchema, signal))),
      this.withSlackUsers && connection.status === "connected"
        ? this.request("slack/users", slackUserListResponseSchema, signal).then(list => list.users).catch(() => null) : null,
    ]);
    const courseMembers = memberLists.flatMap(list => list.members);
    if (courseMembers.some(m => m.courseId !== courseId || !teams.some(t => t.id === m.teamId))) throw new SetupFailure("INVALID_RESPONSE");
    const courseConsents = courseConsentList.consents;
    if (courseConsents.some(c => c.courseId !== courseId || !students.students.some(s => s.id === c.studentId)
      || (c.teamId !== null && !teams.some(t => t.id === c.teamId)))) throw new SetupFailure("INVALID_RESPONSE");
    const loaded = { ...common, students: students.students, pilot, rubric, courseMembers, slackUsers, courseConsents };
    if (!teamId) return loaded;
    const members = { members: courseMembers.filter(m => m.teamId === teamId) };
    // Channel state (a Slack call per team) is read for all teams only in the participants view.
    const read = this.participants ? teams : teams.filter(t => t.id === teamId);
    const [memberships, collection] = await Promise.all([
      Promise.all(read.map(t => this.request(`teams/${t.id}/membership`, teamMembershipSchema, signal))),
      this.request(`teams/${teamId}/collection`, collectionStatusResponseSchema, signal),
    ]);
    // A schema-valid response for a different resource must never enable this team's controls.
    if (memberships.some((m, i) => m.teamId !== read[i]!.id)) throw new SetupFailure("INVALID_RESPONSE");
    const consents = courseConsents.filter(c => members.members.some(member => member.studentId === c.studentId));
    const membership = memberships.find(m => m.teamId === teamId)!;
    if (pilot.courseId !== courseId || membership.teamId !== teamId || collection.teamId !== teamId
      || students.students.some(s => s.courseId !== courseId)
      || members.members.some(m => m.teamId !== teamId || m.courseId !== courseId)) throw new SetupFailure("INVALID_RESPONSE");
    return { ...loaded, members: members.members, consents, membership, collection,
      ...(this.participants ? { courseMemberships: memberships } : {}) };
  }

  private async perform(action?: (signal: AbortSignal) => Promise<string>) {
    if (this.state.busy || this.clock() < this.state.retryAt) return;
    this.dispose();
    const revision = this.revision;
    const controller = this.abort = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    // Keep the current lists on screen until the fresh read replaces them; select() clears them when the course changes.
    this.update({ busy: true, error: "", notice: "" });
    try {
      const notice = action ? await action(controller.signal) : "";
      if (revision !== this.revision) return;
      const loaded = await this.read(controller.signal);
      if (revision === this.revision) this.update({ ...loaded, busy: false, notice });
    } catch (error) {
      if (revision !== this.revision) return;
      const failure = error instanceof SetupFailure ? error : new SetupFailure("UNAVAILABLE");
      if (failure.code === "UNAUTHENTICATED") {
        this.update({ ...detail, busy: false, error: failure.message, retryAt: failure.retryAt, connection: null, courses: [], teams: [] });
        this.signedOut(); return;
      }
      // A failed change may still have been saved, so show the server's current state instead of an empty screen.
      const loaded = action && failure.retryAt <= this.clock() ? await this.read(controller.signal).catch(() => detail) : detail;
      if (revision === this.revision) this.update({ ...detail, ...loaded, busy: false, error: failure.message, retryAt: failure.retryAt });
    } finally { clearTimeout(timeout); }
  }
  refresh = () => this.perform();
  select(courseId: string, teamId = "") {
    if (this.state.busy || this.clock() < this.state.retryAt) return;
    this.update({ courseId, teamId, ...detail });
    return this.refresh();
  }
  mutate<T>(path: string, response: Schema<T>, body: unknown, method = "POST", notice: string | ((value: T) => string) = "저장했습니다. 최신 서버 상태를 확인하세요.") {
    return this.perform(async signal => { const result = await this.request(path, response, signal, method, body); return typeof notice === "function" ? notice(result) : notice; });
  }
  /** Deletes one student; the server refuses a student with consent, inquiry or analysis records. */
  deleteStudent(student: Student) {
    return this.perform(async signal => {
      await this.request(`courses/${this.state.courseId}/students/${student.id}`, deleteStudentResponseSchema, signal, "DELETE").catch((error: unknown) => {
        throw error instanceof SetupFailure && error.code === "CONFLICT" ? new SetupFailure("STUDENT_IN_USE") : error;
      });
      return `${student.displayName} 학생을 삭제했습니다.`;
    });
  }
  /** #100: deletes the selected course; the server refuses one with operating records. The selection clears on success. */
  deleteCourse(course: { id: string; name: string }) {
    return this.perform(async signal => {
      await this.request(`courses/${course.id}`, deleteCourseResponseSchema, signal, "DELETE").catch((error: unknown) => {
        throw error instanceof SetupFailure && error.code === "CONFLICT" ? new SetupFailure("COURSE_IN_USE") : error;
      });
      this.update({ courseId: "", teamId: "", ...detail });
      return `${course.name} 수업을 삭제했습니다.`;
    });
  }
  /** Creates a course and selects it, so its settings open right away. */
  createCourse(name: string, schedule: CourseSchedule | null = null) {
    return this.perform(async signal => {
      const course = await this.request("courses", courseSchema, signal, "POST", { name, schedule });
      this.update({ courseId: course.id, teamId: "" });
      return `${course.name} 수업을 만들었습니다. 이어서 수업 기간과 팀을 설정하세요.`;
    });
  }
  /** One request per team: each may create a Slack channel, so they run in order. */
  registerTeams(rows: { name: string; channelId?: string }[]) {
    const { courseId } = this.state, workspaceId = this.state.connection?.workspace?.id;
    return this.perform(async signal => {
      for (const row of rows) await this.request("teams", teamSchema, signal, "POST", { courseId, workspaceId, ...row });
      return `팀 ${rows.length}개를 등록했습니다.`;
    });
  }
  /** Deletes unused teams one by one; the server refuses a team that has students or records. */
  deleteTeams(teamIds: string[]) {
    return this.perform(async signal => {
      for (const teamId of teamIds) await this.request(`teams/${teamId}`, deleteTeamResponseSchema, signal, "DELETE");
      return `팀 ${teamIds.length}개를 지웠습니다.`;
    });
  }
  /**
   * Saves placement changes: `to` places the student (the server moves it out of its old team);
   * `from` alone takes it out of that team.
   * No Slack account is needed (that is linked separately with linkSlack).
   */
  assignStudents(changes: { studentId: string; from?: string; to?: string }[]) {
    const workspaceId = this.state.connection?.workspace?.id;
    return this.perform(async signal => {
      for (let i = 0; i < changes.length; i += 5) {
        await Promise.all(changes.slice(i, i + 5).map(async ({ studentId, from, to }) => {
          if (from && !to) await this.request(`teams/${from}/members/${studentId}`, removeTeamMemberResponseSchema, signal, "DELETE");
          if (to) await this.request(`teams/${to}/members/${studentId}`, teamMemberSchema, signal, "PUT", { workspaceId });
        }));
      }
      const placed = changes.filter(change => change.to).length, removed = changes.length - placed;
      return [placed && `학생 ${placed}명을 팀에 배치했습니다.`, removed && `학생 ${removed}명을 팀에서 뺐습니다.`].filter(Boolean).join(" ");
    });
  }
  /** Links students to Slack accounts of the connected workspace. */
  linkSlack(links: { studentId: string; slackUserId: string }[]) {
    const workspaceId = this.state.connection?.workspace?.id;
    return this.perform(async signal => {
      for (let i = 0; i < links.length; i += 5) {
        await Promise.all(links.slice(i, i + 5).map(({ studentId, slackUserId }) =>
          this.request(`students/${studentId}/slack`, studentSlackLinkSchema, signal, "PUT", { workspaceId, slackUserId })));
      }
      return `학생 ${links.length}명의 Slack 계정을 연결했습니다.`;
    });
  }
  /**
   * Records "paper consent received" for many students at once, on the course's approved form version.
   * The reference only says it was a bulk record; it carries no personal data.
   */
  /**
   * Registers new students for the whole course. A row that names a team is placed in it; Slack accounts are linked later.
   */
  importStudents(rows: StudentRow[]) {
    const { courseId, teams, students, courseMembers } = this.state;
    const workspaceId = this.state.connection?.workspace?.id;
    return this.perform(async signal => {
      const known = new Map(students.map(s => [normalizeName(s.displayName), s]));
      const assigned = new Set(courseMembers.map(m => m.studentId));
      let created = 0, linked = 0;
      // ponytail: batches of 5 inside the 15s request window; add a bulk endpoint if classes outgrow it.
      for (let i = 0; i < rows.length; i += 5) {
        await Promise.all(rows.slice(i, i + 5).map(async row => {
          let student = known.get(normalizeName(row.name));
          if (!student) { student = await this.request(`courses/${courseId}/students`, studentSchema, signal, "POST", { displayName: row.name }); created++; }
          const teamId = row.team ? teams.find(t => normalizeName(t.name) === normalizeName(row.team!))?.id : undefined;
          if (!teamId || assigned.has(student.id)) return;
          assigned.add(student.id);
          await this.request(`teams/${teamId}/members/${student.id}`, teamMemberSchema, signal, "PUT", { workspaceId });
          linked++;
        }));
      }
      const unlinked = rows.length - linked;
      return `학생 ${created}명을 등록했습니다.${linked ? ` ${linked}명은 적힌 팀에 배정했습니다.` : ""}${unlinked ? ` 팀 배정이 필요한 학생 ${unlinked}명은 아래 목록에서 배정하세요.` : ""}`;
    });
  }
}

export type StudentRow = { name: string; team?: string };
export const normalizeName = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
/**
 * A suggested Slack account for a student, with why: the first rule that finds exactly one person wins
 * (Slack ID, name, nickname, then a name or nickname containing the student's name). Several hits on a rule, or a
 * hit already taken, suggest nothing. Only a suggestion: the professor confirms it with 연결.
 */
export function suggestSlackUser(name: string, users: SlackUser[], taken = new Set<string>()) {
  const target = normalizeName(name);
  if (!target) return null;
  const rules: [string, (user: SlackUser) => boolean][] = [
    ["ID 일치", user => user.id.toLowerCase() === target],
    ["이름 일치", user => normalizeName(user.realName) === target],
    ["닉네임 일치", user => normalizeName(user.displayName) === target],
    ["이름·닉네임에 포함", user => target.length > 1 && [user.realName, user.displayName].some(value => normalizeName(value).includes(target))],
  ];
  for (const [why, rule] of rules) {
    const hits = users.filter(rule);
    if (hits.length) return hits.length === 1 && !taken.has(hits[0]!.id) ? { user: hits[0]!, why } : null;
  }
  return null;
}
export const matchSlackUser = (name: string, users: SlackUser[], taken = new Set<string>()) => suggestSlackUser(name, users, taken)?.user ?? null;
export const slackUserName = (user: SlackUser) => user.realName || user.displayName || "이름 없는 Slack 사용자";

const csvHeaders = new Set(["이름", "학생", "학생 이름", "표시명", "학생 표시명", "name", "displayname"]);
/**
 * Pasted lines or CSV rows: the first column is the student name, an optional second column the team name.
 * Skips a header row, blanks and repeats; reports lines whose name the API would reject.
 */
export function parseStudentRows(text: string) {
  const rows: StudentRow[] = [], invalidLines: number[] = [], seen = new Set<string>();
  text.replace(/^﻿/, "").split(/\r?\n/).forEach((line, index) => {
    const [name = "", team = ""] = csvCells(line);
    if (!name || (index === 0 && csvHeaders.has(name.toLowerCase()))) return;
    if (!createStudentSchema.safeParse({ displayName: name }).success) { invalidLines.push(index + 1); return; }
    const key = normalizeName(name);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(team ? { name, team } : { name });
  });
  return { rows, invalidLines };
}
/** Cells of one CSV (or tab-separated) line; quoted cells may hold commas and doubled quotes. */
function csvCells(line: string) {
  const cells: string[] = [];
  let cell = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (char === "," || char === "\t") { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}
/** Default name format: a Korean name of 2–5 syllables, spaces ignored. */
export const looksLikeName = (value: string) => {
  const compact = value.replace(/\s+/g, "");
  return /^[가-힣]{2,5}$/.test(compact) && !/(학과|학부|전공|대학)$/.test(compact); // department names are Hangul too
};
const headerKey = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const nameHeaders = ["이름", "성명", "학생명", "학생 이름", "학생이름", "표시명", "name", "student", "student name", "full name", "fullname"];
const teamHeaders = ["팀", "팀명", "팀 이름", "조", "team", "team name", "group"];
// 학번·학과·학년 are recognised only so their header row is skipped; they are never stored.
const otherHeaders = ["학번", "번호", "student id", "id", "학과", "전공", "department", "major", "학년", "grade", "year"];
/**
 * Students from a CSV file. The name column is found in three steps: a header that reads like a name column,
 * else the column whose cells look like names; a header column is used only if its cells look like names too.
 * A team column is a team-like header, or (without a header) a column holding only this course's team names.
 */
export function readStudentCsv(text: string, teamNames: string[] = []) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(line => line.trim()).map(csvCells);
  const header = (lines[0] ?? []).map(headerKey);
  const find = (names: string[], loose: string[] = []) => {
    const exact = header.findIndex(cell => names.includes(cell));
    return exact >= 0 ? exact : header.findIndex(cell => loose.some(word => cell.includes(word)) && !teamHeaders.some(word => cell === word));
  };
  const named = find(nameHeaders, ["이름", "성명", "name"]), teamed = find(teamHeaders);
  const hasHeader = named >= 0 || teamed >= 0 || header.some(cell => otherHeaders.includes(cell));
  const body = hasHeader ? lines.slice(1) : lines;
  const width = Math.max(0, ...body.map(cells => cells.length));
  const nameRatio = (column: number) => {
    if (hasHeader && (otherHeaders.includes(header[column] ?? "") || column === teamed)) return 0;
    const cells = body.map(cells => cells[column] ?? "").filter(Boolean);
    return cells.length ? cells.filter(looksLikeName).length / cells.length : 0;
  };
  let column = named >= 0 && nameRatio(named) >= .5 ? named : -1;
  if (column < 0) {
    const ratios = Array.from({ length: width }, (_, i) => nameRatio(i));
    const best = ratios.indexOf(Math.max(0, ...ratios));
    column = ratios[best]! >= .5 ? best : width === 1 && !hasHeader ? 0 : -1;
  }
  if (column < 0 || !body.length) return { rows: [], nameColumn: null, error: "이름 열을 찾지 못했습니다. 이름(예: 홍길동)이 든 열이 있는지 확인하세요." };
  const known = new Set(teamNames.map(normalizeName));
  const team = teamed >= 0 ? teamed : hasHeader ? -1 : Array.from({ length: width }, (_, i) => i).find(i => i !== column
    && body.some(cells => cells[i]) && body.every(cells => !cells[i] || known.has(normalizeName(cells[i]!)))) ?? -1;
  const rows: StudentRow[] = [], seen = new Set<string>();
  for (const cells of body) {
    const name = cells[column] ?? "", teamName = team >= 0 ? cells[team] ?? "" : "";
    if (!name || !createStudentSchema.safeParse({ displayName: name }).success || seen.has(normalizeName(name))) continue;
    seen.add(normalizeName(name));
    rows.push(teamName ? { name, team: teamName } : { name });
  }
  return { rows, nameColumn: hasHeader ? lines[0]![column] ?? null : null, error: "" };
}
/** One student as a line of the paste box, quoting a name that holds a comma. */
export const studentLine = (row: StudentRow) => [/[",\t]/.test(row.name) ? `"${row.name.replace(/"/g, '""')}"` : row.name, row.team].filter(Boolean).join(", ");

export type TeamRow = { name: string; channel: string };
/** The next "N팀" after the course's highest numbered team, for the row at `index` of the registration form. */
export function defaultTeamName(existing: string[], index: number) {
  const numbers = existing.map(name => /^(\d+)\s*팀$/.exec(name.normalize("NFKC").trim())?.[1]).filter(Boolean).map(Number);
  return `${Math.max(0, ...numbers) + 1 + index}팀`;
}
/**
 * Teams to create from the form rows: blank rows are skipped, a blank name takes the row's default name,
 * and an entirely blank form still registers one team with the first default name.
 */
export function teamsToRegister(rows: TeamRow[], existing: string[]) {
  const used = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.name.trim() || row.channel.trim());
  return (used.length ? used : [{ row: rows[0] ?? { name: "", channel: "" }, index: 0 }]).map(({ row, index }) => ({
    name: row.name.trim() || defaultTeamName(existing, index),
    ...(row.channel.trim() ? { channelId: channelIdFrom(row.channel) } : {}),
  }));
}
/** A channel ID from the bare ID or a pasted Slack channel link (…/archives/C0123ABCD). */
export const channelIdFrom = (value: string) => /\b(C[A-Z0-9]{8,})\b/.exec(value.trim())?.[1] ?? "";

/**
 * Collection status for every team of the course at once (participants view): reasons shared by all teams once,
 * the rest per team, from the course-wide members, consents and channel checks already loaded there.
 */
export function courseActivationReasons(state: SetupState, now = Date.now()) {
  const common: string[] = [];
  if (state.error) common.push("최신 설정 상태를 다시 조회하세요.");
  if (state.connection?.status !== "connected") common.push("Slack 연결과 권한을 확인하세요.");
  if (!state.pilot?.startsAt) common.push("실제 수업 시작일을 설정하세요.");
  if (!state.pilot?.policyApproved || !state.pilot.endsAt || Date.parse(state.pilot.endsAt) <= now) common.push("승인된 동의서와 미래의 수업 종료일이 필요합니다.");
  const byTeam: Record<string, string[]> = {};
  for (const team of state.teams) {
    const reasons: string[] = [], members = state.courseMembers.filter(m => m.teamId === team.id);
    if (!members.length) reasons.push("팀에 학생을 배치하세요.");
    else {
      if (!state.courseMemberships.find(m => m.teamId === team.id)?.complete) reasons.push("봇·학생 참여 또는 미매핑 계정을 확인하세요.");
      if (members.some(m => !m.slackUserId)) reasons.push("팀 참가자의 Slack 계정을 연결하세요.");
      if (members.some(m => !state.courseConsents.some(c => c.studentId === m.studentId
        && c.status === "granted" && c.version === state.pilot?.consentVersion))) reasons.push("참가자 전원의 동의서가 필요합니다.");
    }
    byTeam[team.id] = reasons;
  }
  return { common, byTeam };
}
export function activationReasons(state: SetupState, now = Date.now()) {
  const reasons: string[] = [];
  if (state.busy || state.error || !state.collection) reasons.push("최신 설정 상태를 다시 조회하세요.");
  if (state.connection?.status !== "connected") reasons.push("Slack 연결과 권한을 확인하세요.");
  if (!state.pilot?.startsAt) reasons.push("실제 수업 시작일을 설정하세요.");
  if (!state.pilot?.policyApproved || !state.pilot.endsAt || Date.parse(state.pilot.endsAt) <= now) reasons.push("승인된 동의서와 미래의 수업 종료일이 필요합니다.");
  if (!state.membership?.complete) reasons.push("봇·학생 참여 또는 미매핑 계정을 확인하세요.");
  if (state.members.some(m => !m.slackUserId)) reasons.push("팀 참가자의 Slack 계정을 연결하세요.");
  if (!state.members.length || state.members.some(m => !state.consents.some(c => c.studentId === m.studentId
    && c.status === "granted" && c.version === state.pilot?.consentVersion))) reasons.push("참가자 전원의 동의서가 필요합니다.");
  return reasons;
}
