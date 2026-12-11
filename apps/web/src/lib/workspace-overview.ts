import { courseListResponseSchema, slackConnectionSchema, teamListResponseSchema, type SlackConnection } from "@teamplanet/contracts";

export class WorkspaceOverviewSessionExpired extends Error {}

export type WorkspaceOverviewMetrics = {
  courseCount: number | null;
  teamCount: number | null;
  slackStatus: SlackConnection["status"] | null;
  /** Each course with its team count, so the home page can open a course directly. */
  courses: { id: string; name: string; teamCount: number | null }[];
};

export async function readWorkspaceOverview(signal: AbortSignal, fetcher = fetch): Promise<WorkspaceOverviewMetrics> {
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

  const [courses, teams, slack] = await Promise.all([
    read("courses", courseListResponseSchema),
    read("teams", teamListResponseSchema),
    read("slack/connection", slackConnectionSchema),
  ]);
  return {
    courseCount: courses?.courses.length ?? null, teamCount: teams?.teams.length ?? null, slackStatus: slack?.status ?? null,
    courses: (courses?.courses ?? []).map(course => ({ id: course.id, name: course.name, teamCount: teams ? teams.teams.filter(team => team.courseId === course.id).length : null })),
  };
}
