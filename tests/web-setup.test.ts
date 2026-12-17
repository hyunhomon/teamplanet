import { expect, test } from "bun:test";
import { course, team, student, consent, workspace, failures } from "@teamplanet/contracts/fixtures";
import { activateTeamResponseSchema, inviteTeamResponseSchema, courseRubricResponseSchema, type RubricSelection } from "@teamplanet/contracts";
import { activationReasons, courseActivationReasons, channelIdFrom, defaultTeamName, teamsToRegister, readStudentCsv, studentLine, matchSlackUser, suggestSlackUser, parseStudentRows, SetupController, setupLocation, workspaceFragment, workspaceHref } from "../apps/web/src/lib/setup";

const at = Date.parse("2026-10-26T00:00:00.000Z");
function fixture(withSlackUsers = false, selection = { courseId: course.response.id, teamId: "" }) {
  const calls: { path: string; method: string; body: unknown }[] = [];
  let activated = false;
  let denied = false;
  let mismatched = false;
  let signedOut = false;
  let delay: Promise<void> | null = null;
  const replies: Record<string, unknown> = {
    "slack/connection": { status: "connected", workspace: { ...workspace, name: "합성 워크스페이스", installedAt: "2026-10-26T00:00:00.000Z", createdAt: undefined }, missingScopes: [] },
    courses: course.list, teams: team.list,
    [`courses/${course.response.id}/students`]: student.list,
    [`courses/${course.response.id}/pilot`]: { courseId: course.response.id, professorEmail: "professor-a@example.invalid", startsAt: "2026-10-01T00:00:00.000Z", consentVersion: consent.grant.version, endsAt: "2027-02-28T00:00:00.000Z", policyApproved: true },
    [`courses/${course.response.id}/rubric`]: { courseId: course.response.id, selection: null, updatedAt: null },
    [`teams/${team.response.id}/members`]: team.members,
    "slack/users": { workspaceId: workspace.id, users: [
      { id: "USYNTHNAME1", displayName: "", realName: "합성 학생 가" },
      { id: "USYNTHNAME2", displayName: "동명", realName: "합성 동명" }, { id: "USYNTHNAME3", displayName: "동명", realName: "" },
    ] },
    [`teams/${team.response.id}/membership`]: { teamId: team.response.id, checkedAt: "2026-10-26T00:00:00.000Z", botInChannel: true, members: [{ ...team.members.members[0], inChannel: true }], unmappedChannelMembers: [], complete: true },
  };
  // Keep exact shared response shapes; no actual workspace or student data.
  const connection = replies["slack/connection"] as { workspace: Record<string, unknown> };
  delete connection.workspace.createdAt;
  const membership = replies[`teams/${team.response.id}/membership`] as { members: Record<string, unknown>[] };
  membership.members = [{ studentId: student.response.id, slackUserId: team.member.slackUserId, inChannel: true }];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace("/v1/", "");
    const method = init?.method ?? "GET";
    calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (delay) await delay;
    if (signedOut) return Response.json(failures.signedOut.body, { status: 401 });
    if (method === "PUT" && path.endsWith("/rubric")) {
      replies[path] = { courseId: course.response.id, selection: JSON.parse(String(init?.body)), updatedAt: new Date(at).toISOString() };
      return Response.json(replies[path]);
    }
    if (method === "POST" && path.endsWith("activate")) {
      if (denied) return Response.json(failures.missingConsent.body, { status: 409 });
      activated = true; return Response.json(team.activated);
    }
    if (method === "POST" && path.endsWith("invite")) return Response.json(team.manualInvite);
    if (method === "POST" && path.endsWith("/students")) {
      const { displayName } = JSON.parse(String(init?.body));
      return Response.json({ ...student.response, id: `student_00000000-0000-4000-8000-0000000001${String(calls.length).padStart(2, "0")}`, displayName }, { status: 201 });
    }
    if (method === "PUT" && path.includes("/members/")) {
      const studentId = path.split("/").at(-1);
      return Response.json({ teamId: team.response.id, studentId, courseId: course.response.id, workspaceId: workspace.id, slackUserId: JSON.parse(String(init?.body)).slackUserId ?? null });
    }
    if (method === "DELETE" && path.includes("/members/")) {
      return Response.json({ teamId: path.split("/").at(-3), studentId: path.split("/").at(-1), removed: true });
    }
    if (method === "PUT" && path.endsWith("/slack")) {
      return Response.json({ studentId: path.split("/").at(-2), ...JSON.parse(String(init?.body)) });
    }
    if (path.endsWith("/collection")) return Response.json({ teamId: mismatched ? "team_00000000-0000-4000-8000-000000000002" : team.response.id, collectionStatus: activated ? "active" : "inactive", windows: [] });
    if (path.endsWith("/consents")) return Response.json({ consents: [consent.response] });
    if (!(path in replies)) throw new Error(`Unexpected request: ${path}`);
    return Response.json(replies[path]);
  }) as typeof fetch;
  let expired = 0;
  const controller = new SetupController(() => expired++, fetcher, selection, () => at, withSlackUsers);
  return { controller, calls, replies, expired: () => expired,
    deny: () => { denied = true; }, mismatch: () => { mismatched = true; },
    signOut: () => { signedOut = true; }, delay: (value: Promise<void>) => { delay = value; } };
}

test("opening a professor screen without a course waits for a selection before loading details", async () => {
  const h = fixture(false, { courseId: "", teamId: "" });
  await h.controller.refresh();
  expect(h.controller.getSnapshot()).toMatchObject({ courseId: "", teamId: "", courses: course.list.courses });
  expect(h.calls.map(call => call.path)).toEqual(["slack/connection", "courses", "teams"]);
  await h.controller.select(course.response.id);
  expect(h.controller.getSnapshot()).toMatchObject({ courseId: course.response.id, students: student.list.students });
});

test("restores selection from server lists and live membership, not client query flags", async () => {
  const h = fixture(); await h.controller.refresh();
  const s = h.controller.getSnapshot();
  expect(s.error).toBe(""); expect(s.courseId).toBe(course.response.id); expect(s.teamId).toBe(team.response.id);
  expect(s.collection?.collectionStatus).toBe("inactive"); expect(activationReasons(s, at)).toEqual([]);
  expect(h.calls.every(c => c.method === "GET")).toBe(true);
});
test("activation is not optimistic; a denial reloads server state and keeps activation blocked", async () => {
  const h = fixture(); await h.controller.refresh(); h.deny();
  await h.controller.mutate(`teams/${team.response.id}/activate`, activateTeamResponseSchema, {});
  expect(h.controller.getSnapshot().collection?.collectionStatus).toBe("inactive");
  expect(h.controller.getSnapshot().students).toEqual(student.list.students);
  expect(h.calls.at(-1)?.method).toBe("GET");
  expect(h.controller.getSnapshot().error).toContain("동의");
  expect(activationReasons(h.controller.getSnapshot(), at).length).toBeGreaterThan(0);
});
test("student rows take the first column as name and an optional team, skipping header, blanks and repeats", () => {
  const text = '﻿이름,팀\r\n합성 학생 가,1팀\r\n"합성, 학생 나"\r\n\r\n합성  학생 가,2팀\r\n합성 학생 다\t2팀\r\n' + "x".repeat(201);
  expect(parseStudentRows(text)).toEqual({
    rows: [{ name: "합성 학생 가", team: "1팀" }, { name: "합성, 학생 나" }, { name: "합성 학생 다", team: "2팀" }], invalidLines: [7],
  });
});
test("Slack name matching links only one unambiguous, untaken person", () => {
  const users = [{ id: "USYNTHNAME1", displayName: "", realName: "합성 학생 가" }, { id: "USYNTHNAME2", displayName: "동명", realName: "" }, { id: "USYNTHNAME3", displayName: "동명", realName: "" }];
  expect(matchSlackUser(" 합성  학생 가 ", users)?.id).toBe("USYNTHNAME1");
  expect(matchSlackUser("동명", users)).toBeNull();
  expect(matchSlackUser("합성 학생 가", users, new Set(["USYNTHNAME1"]))).toBeNull();
  const more = [...users, { id: "USYNTHNICK1", displayName: "하늘이", realName: "김하늘 (20231234)" }];
  expect(suggestSlackUser("usynthname2", more)).toEqual({ user: more[1], why: "ID 일치" });
  expect(suggestSlackUser("하늘이", more)).toEqual({ user: more[3], why: "닉네임 일치" });
  expect(suggestSlackUser("김하늘", more)).toEqual({ user: more[3], why: "이름·닉네임에 포함" });
  expect(suggestSlackUser("학생", [...more, { id: "USYNTHNAME4", displayName: "", realName: "학생 회장" }])).toBeNull(); // in two names
  expect(channelIdFrom("https://example.slack.com/archives/CSYNTH0042")).toBe("CSYNTH0042");
  expect(channelIdFrom("#general")).toBe("");
});

test("CSV students: a name-like header whose cells look like names, else the column of names; other columns are not kept", () => {
  // 학번·이름·학과·학년 with the name column found by its header.
  expect(readStudentCsv("학번,이름,학과,학년\r\n20240001,김하늘,컴퓨터공학과,3\r\n20240002,이 서 준,경영학과,2\r\n20240003,김하늘,수학과,1")).toEqual({
    rows: [{ name: "김하늘" }, { name: "이 서 준" }], nameColumn: "이름", error: "",
  });
  // The "Name" header holds IDs, so the column that holds names is used instead.
  expect(readStudentCsv("Name,Student Name\nu001,박민지\nu002,최유진").rows).toEqual([{ name: "박민지" }, { name: "최유진" }]);
  // No header: the name column is found by its contents, and a column of this course's team names becomes the team.
  expect(readStudentCsv("20240001,정다은,1팀\n20240002,한지민,2팀", ["1팀", "2팀"]).rows).toEqual([{ name: "정다은", team: "1팀" }, { name: "한지민", team: "2팀" }]);
  expect(readStudentCsv("학번,학과\n20240001,경영학과").error).toContain("이름 열");
  expect(studentLine({ name: "Kim, Ha", team: "1팀" })).toBe('"Kim, Ha", 1팀');
});

test("team rows: a blank name takes the next numbered name, blank rows are skipped, an empty form still adds one team", () => {
  expect(defaultTeamName(["1팀", "2팀", "디자인팀"], 0)).toBe("3팀");
  expect(defaultTeamName([], 2)).toBe("3팀");
  expect(teamsToRegister([{ name: "", channel: "" }], ["1팀"])).toEqual([{ name: "2팀" }]);
  expect(teamsToRegister([
    { name: "알파", channel: "" },
    { name: "", channel: "https://example.slack.com/archives/CSYNTH0042" },
    { name: "", channel: "" },
  ], [])).toEqual([{ name: "알파" }, { name: "2팀", channelId: "CSYNTH0042" }]);
});
test("bulk import registers new students and places rows that name a team, without waiting for a Slack account", async () => {
  const h = fixture(true); await h.controller.refresh();
  await h.controller.importStudents([{ name: "합성 학생 가", team: team.response.name }, { name: "동명", team: team.response.name }, { name: student.response.displayName }]);
  const writes = h.calls.filter(c => c.method !== "GET");
  expect(writes.filter(c => c.method === "POST").map(c => c.body)).toEqual([{ displayName: "합성 학생 가" }, { displayName: "동명" }]);
  const puts = writes.filter(c => c.method === "PUT");
  expect(puts).toHaveLength(2);
  for (const put of puts) {
    expect(put.path).toContain(`teams/${team.response.id}/members/`);
    expect(put.body).toEqual({ workspaceId: team.response.workspaceId });
  }
  expect(h.controller.getSnapshot().notice).toContain("2명은 적힌 팀에 배정했습니다");
  expect(h.calls.at(-1)?.method).toBe("GET");
});
test("Slack accounts are linked per student, apart from team placement", async () => {
  const h = fixture(true); await h.controller.refresh();
  await h.controller.linkSlack([{ studentId: student.response.id, slackUserId: "USYNTHNAME1" }]);
  const put = h.calls.find(c => c.method === "PUT");
  expect(put).toMatchObject({ path: expect.stringContaining(`students/${student.response.id}/slack`), body: { workspaceId: team.response.workspaceId, slackUserId: "USYNTHNAME1" } });
  expect(h.controller.getSnapshot().notice).toBe("학생 1명의 Slack 계정을 연결했습니다.");
});
test("a move is one placement in the new team (the server moves it out); a removal only takes it out", async () => {
  const h = fixture(true); await h.controller.refresh();
  const other = "team_00000000-0000-4000-8000-000000000002", sid = student.response.id;
  await h.controller.assignStudents([{ studentId: sid, from: team.response.id, to: other }, { studentId: "student_00000000-0000-4000-8000-000000000199", from: other }]);
  const writes = h.calls.filter(c => c.method !== "GET").map(c => `${c.method} ${c.path.replace(/^.*\/v1\//, "")}`);
  expect(writes).toEqual([`PUT teams/${other}/members/${sid}`, `DELETE teams/${other}/members/student_00000000-0000-4000-8000-000000000199`]);
  expect(h.controller.getSnapshot().notice).toBe("학생 1명을 팀에 배치했습니다. 학생 1명을 팀에서 뺐습니다.");
});
test("successful activation is followed by a fresh server read", async () => {
  const h = fixture(); await h.controller.refresh();
  await h.controller.mutate(`teams/${team.response.id}/activate`, activateTeamResponseSchema, {});
  expect(h.controller.getSnapshot().collection?.collectionStatus).toBe("active");
  expect(h.calls.find(c => c.method === "POST")?.body).toEqual({});
  expect(h.calls.at(-1)?.method).toBe("GET");
});
test("rubric remains unset until explicit save and restores from a later server read", async () => {
  const h = fixture(); await h.controller.refresh();
  expect(h.controller.getSnapshot().rubric?.selection).toBeNull();
  const selection: RubricSelection = { rubricVersion: "communication-v1", selectedCompetencies: ["clarity", "decision_execution"] };
  await h.controller.mutate(`courses/${course.response.id}/rubric`, courseRubricResponseSchema, selection, "PUT");
  expect(h.controller.getSnapshot().rubric?.selection).toEqual(selection);
  await h.controller.refresh();
  expect(h.controller.getSnapshot().rubric?.selection).toEqual(selection);
  expect(h.calls.filter(c => c.method === "PUT")).toHaveLength(1);
});

test("another course's rubric response is rejected even when team responses are valid", async () => {
  const h = fixture(); h.replies[`courses/${course.response.id}/rubric`] = {
    courseId: "course_00000000-0000-4000-8000-000000000002", selection: null, updatedAt: null,
  };
  await h.controller.refresh();
  expect(h.controller.getSnapshot().rubric).toBeNull();
  expect(h.controller.getSnapshot().error).not.toBe("");
});
test("schema-valid response for another team cannot enable activation", async () => {
  const h = fixture(); h.mismatch(); await h.controller.refresh();
  expect(h.controller.getSnapshot().error).not.toBe(""); expect(h.controller.getSnapshot().collection).toBeNull();
});
test("manual invitation is preserved as an actionable result", async () => {
  const h = fixture(); await h.controller.refresh();
  await h.controller.mutate(`teams/${team.response.id}/invite`, inviteTeamResponseSchema, { studentId: student.response.id }, "POST", result => result.status);
  expect(h.controller.getSnapshot().notice).toBe("manual_invite_required");
});
test("duplicate writes are suppressed and disposed reads cannot revive setup state", async () => {
  const h = fixture(); await h.controller.refresh();
  const before = h.controller.getSnapshot();
  let finish!: () => void;
  h.delay(new Promise<void>(resolve => { finish = resolve; }));
  const pending = h.controller.mutate(`teams/${team.response.id}/activate`, activateTeamResponseSchema, {});
  // The lists stay on screen while the write is in flight.
  expect(h.controller.getSnapshot()).toMatchObject({ busy: true, students: before.students, collection: before.collection });
  await h.controller.mutate(`teams/${team.response.id}/activate`, activateTeamResponseSchema, {});
  expect(h.calls.filter(c => c.method === "POST")).toHaveLength(1);
  const reads = h.calls.length;
  h.controller.dispose(); finish(); await pending;
  expect(h.calls.length).toBe(reads); // no read after dispose
  expect(h.controller.getSnapshot().collection).toEqual(before.collection);
  expect(h.controller.getSnapshot().students).toEqual(before.students);
});
test("session loss removes account-specific state and triggers login", async () => {
  const h = fixture(); await h.controller.refresh(); h.signOut(); await h.controller.refresh();
  expect(h.expired()).toBe(1); expect(h.controller.getSnapshot().courses).toEqual([]); expect(h.controller.getSnapshot().students).toEqual([]);
});
test("OAuth outcomes and resource IDs survive login routing; arbitrary URLs and tokens do not", () => {
  const value = setupLocation(`?slack=cancelled&course=${course.response.id}&team=${team.response.id}&token=secret&next=https://evil.invalid`);
  expect(value.view).toBe("setup"); expect(value.outcome).toBe("cancelled"); expect(value.courseId).toBe(course.response.id);
  expect(value.search).not.toContain("secret"); expect(value.search).not.toContain("evil");
  expect(setupLocation("?slack=<script>&course=bad&team=wrong").search).toBe("");
});

test("workspace menu preserves validated selection and restores older setup and analysis links", () => {
  const courseId = course.response.id;
  const teamId = team.response.id;
  const runId = "run_00000000-0000-4000-8000-000000000001";
  expect(setupLocation("").view).toBe("overview");
  expect(setupLocation(`?course=${courseId}`).view).toBe("setup");
  expect(setupLocation(`?view=analysis&team=${teamId}&run=${runId}`)).toMatchObject({ view: "analysis", runId, teamId });
  for (const view of ["overview", "setup", "students", "participants", "inquiries"] as const) {
    const href = workspaceHref(view, { courseId, teamId, runId });
    expect(setupLocation(href.slice("/workspace".length))).toMatchObject({ view, courseId, teamId, runId: "" });
  }
  expect(workspaceFragment("#activate-title")).toBe("#activate-title");
  expect(workspaceFragment("#slack-links-title")).toBe("#slack-links-title");
  expect(workspaceFragment("#unrecognized-token")).toBe("");
});

test("429 Retry-After prevents additional reads until the server deadline", async () => {
  let now = at;
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return Response.json({ error: { ...failures.rateLimited.body.error, retryAfterSeconds: 60 } }, { status: 429, headers: { "Retry-After": "120" } });
  }) as unknown as typeof fetch;
  const controller = new SetupController(() => {}, fetcher, { courseId: "", teamId: "" }, () => now);
  await controller.refresh();
  expect(controller.getSnapshot().retryAt).toBe(at + 120_000);
  const count = calls; now += 60_000; await controller.refresh(); expect(calls).toBe(count);
  now += 60_000; await controller.refresh(); expect(calls).toBeGreaterThan(count);
});

test("collection status covers every team of the course at once, with each team's own blocking reasons", async () => {
  const h = fixture(true); await h.controller.refresh();
  const s = h.controller.getSnapshot();
  expect(courseActivationReasons(s, at)).toEqual({ common: [], byTeam: { [team.response.id]: [] } });
  const withEmptyTeam = { ...s, teams: [...s.teams, { ...s.teams[0]!, id: "team_00000000-0000-4000-8000-0000000000e1" }] };
  expect(courseActivationReasons(withEmptyTeam, at).byTeam["team_00000000-0000-4000-8000-0000000000e1"]).toEqual(["팀에 학생을 배치하세요."]);
  const unconsented = { ...s, courseConsents: [] };
  expect(courseActivationReasons(unconsented, at).byTeam[team.response.id]).toEqual(["참가자 전원의 동의서가 필요합니다."]);
});
