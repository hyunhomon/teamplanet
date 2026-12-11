import { expect, test } from "bun:test";
import { course, team, workspace } from "@teamplanet/contracts/fixtures";
import { readWorkspaceOverview, WorkspaceOverviewSessionExpired } from "../apps/web/src/lib/workspace-overview";

test("the workspace summary reads and counts validated data from the three owned, uncached routes", async () => {
  const signal = new AbortController().signal;
  const { createdAt, ...identity } = workspace;
  const payloads = new Map<string, unknown>([
    ["/v1/courses", course.list],
    ["/v1/teams", team.list],
    ["/v1/slack/connection", { status: "connected", workspace: { ...identity, name: "합성 Slack", installedAt: createdAt }, missingScopes: [] }],
  ]);
  const paths: string[] = [];
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", signal });
    expect(init?.method ?? "GET").toBe("GET");
    const path = String(url);
    paths.push(path);
    return Response.json(payloads.get(path));
  };

  expect(await readWorkspaceOverview(signal, fetcher as typeof fetch)).toEqual({ courseCount: 1, teamCount: 1, slackStatus: "connected",
    courses: [{ id: course.response.id, name: course.response.name, teamCount: team.list.teams.filter(t => t.courseId === course.response.id).length }] });
  expect(paths.sort()).toEqual([...payloads.keys()].sort());
});

test("a genuine empty list is distinct from malformed or unavailable metrics", async () => {
  const fetcher = async (url: string | URL | Request) => {
    if (url === "/v1/courses") return Response.json({ courses: [] });
    if (url === "/v1/teams") return Response.json({ teams: ["not a team"] });
    return new Response(null, { status: 503 });
  };

  expect(await readWorkspaceOverview(new AbortController().signal, fetcher as typeof fetch)).toEqual({
    courseCount: 0, teamCount: null, slackStatus: null, courses: [],
  });
});

test("an unauthorized metric invalidates the summary instead of displaying its partial data", async () => {
  const fetcher = async (url: string | URL | Request) => url === "/v1/teams"
    ? new Response(null, { status: 401 })
    : Response.json(course.list);

  await expect(readWorkspaceOverview(new AbortController().signal, fetcher as typeof fetch)).rejects.toThrow(WorkspaceOverviewSessionExpired);
});
