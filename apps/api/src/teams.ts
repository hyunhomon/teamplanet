import { Hono, type Context } from "hono";
import {
  createTeamSchema, inviteTeamSchema, linkStudentSlackSchema, setTeamMemberSchema, slackChannelIdSchema, slackUserIdSchema, studentIdSchema, teamParamsSchema,
  teamStudentParamsSchema, type DeleteTeamResponse, type RemoveTeamMemberResponse, type InviteTeamResponse, type StudentSlackLink, type Team, type TeamMember, type TeamMembership,
} from "@teamplanet/contracts";
import { iso } from "./auth";
import { apiError, parseBody } from "./errors";
import { audit, owned } from "./guard";
import { callSlack, slackBot, slackFailure, slackNotConnected, type SlackEnv, type SlackFetch } from "./slack";

type TeamRow = { id: string; course_id: string; workspace_id: string; channel_id: string; name: string; collection_status: Team["collectionStatus"] };
const toTeam = (team: TeamRow): Team => ({
  id: team.id, courseId: team.course_id, workspaceId: team.workspace_id,
  channelId: team.channel_id, name: team.name, collectionStatus: team.collection_status,
});
type MemberRow = { team_id: string; student_id: string; course_id: string; workspace_id: string; slack_user_id: string | null };
const toMember = (row: MemberRow): TeamMember => ({
  teamId: row.team_id, studentId: row.student_id, courseId: row.course_id, workspaceId: row.workspace_id, slackUserId: row.slack_user_id,
});
const MEMBERS_SQL = `SELECT m.team_id, m.student_id, m.course_id, m.workspace_id, s.slack_user_id FROM team_members m
  LEFT JOIN student_slack_mappings s ON s.student_id = m.student_id WHERE m.team_id = ? ORDER BY m.student_id`;

/** `teamplanet-{course}-{team}` within Slack's rules: lowercase, no spaces or punctuation except - and _, at most 80 chars. */
export function channelName(courseName: string, teamName: string) {
  const slug = (value: string) => value.normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  return `teamplanet-${slug(courseName) || "course"}-${slug(teamName) || "team"}`.slice(0, 80).replace(/-+$/, "");
}

/** Current channel membership from Slack, or the error Response to return. Shared by the membership API and activation (#8). */
export async function liveMembership(
  context: Context<SlackEnv>, team: Pick<TeamRow, "id" | "workspace_id" | "channel_id">, send: SlackFetch, now: () => number,
): Promise<TeamMembership | Response> {
  const bot = await slackBot(context, team.workspace_id);
  if (!bot || bot.workspaceId !== team.workspace_id) return slackNotConnected(context);
  const channelMembers = new Set<string>();
  let botInChannel: boolean;
  try {
    const info = await callSlack(send, bot.token, "conversations.info", { channel: team.channel_id });
    if (!info.ok) return slackFailure(context, "conversations.info", info);
    botInChannel = info.body.channel?.is_member === true && info.body.channel?.is_archived !== true;
    let cursor = "";
    do {
      const page = await callSlack(send, bot.token, "conversations.members", { channel: team.channel_id, limit: "200", ...(cursor ? { cursor } : {}) });
      if (!page.ok) return slackFailure(context, "conversations.members", page);
      for (const id of page.body.members ?? []) if (slackUserIdSchema.safeParse(id).success) channelMembers.add(id);
      cursor = typeof page.body.response_metadata?.next_cursor === "string" ? page.body.response_metadata.next_cursor : "";
    } while (cursor);
  } catch {
    return slackFailure(context, "conversations.members", { error: "network" });
  }
  const { results } = await context.env.DB.prepare(MEMBERS_SQL).bind(team.id).all<MemberRow>();
  const members = results.flatMap(row => row.slack_user_id
    ? [{ studentId: row.student_id, slackUserId: row.slack_user_id, inChannel: channelMembers.has(row.slack_user_id) }] : []);
  const known = new Set([bot.botUserId, ...members.map(member => member.slackUserId)]);
  // ponytail: any unmapped account (also other apps' bots) blocks completeness; add a per-user bot lookup if pilots need other apps.
  const unmappedChannelMembers = [...channelMembers].filter(id => !known.has(id)).sort();
  // A placed student without a linked Slack account cannot be in the channel yet, so the team is not complete.
  const complete = botInChannel && results.length > 0 && members.length === results.length && members.every(member => member.inChannel) && unmappedChannelMembers.length === 0;
  return { teamId: team.id, checkedAt: iso(now()), botInChannel, members, unmappedChannelMembers, complete };
}

const notFound = (context: Context) => apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
const invalid = (context: Context, path: string, message: string) =>
  apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.", { issues: [{ path: [path], message }] });
const isUniqueViolation = (error: unknown) => error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
// Invite failures where only a Slack admin can help; never reported as success.
const manualInviteErrors = new Set(["cant_invite", "user_is_restricted", "ura_max_channels", "no_permission", "user_not_found", "org_user_not_in_team"]);

export function teamRoutes(now: () => number, send: SlackFetch) {
  const routes = new Hono<SlackEnv>();
  const params = (context: Context<SlackEnv>) => teamParamsSchema.safeParse({ teamId: context.req.param("teamId") });

  routes.get("/teams", async context => {
    const { results } = await context.env.DB.prepare(`SELECT t.* FROM teams t JOIN courses c ON c.id = t.course_id
      WHERE c.professor_id = ? ORDER BY t.name, t.id`).bind(context.get("professor").id).all<TeamRow>();
    return context.json({ teams: results.map(toTeam) }, 200);
  });

  routes.post("/teams", async context => {
    const input = await parseBody(context, createTeamSchema);
    if (input.error) return input.error;
    const { courseId, workspaceId, name } = input.data;
    const db = context.env.DB;
    const course = await owned<{ name: string }>(context, "course", courseId);
    if (!course) return notFound(context);
    const bot = await slackBot(context);
    if (!bot) return slackNotConnected(context);
    if (workspaceId !== bot.workspaceId) return invalid(context, "workspaceId", "이 계정에 연결된 Slack 워크스페이스를 선택하세요.");
    // Check our own registry before touching Slack, so a retry never creates or joins a second channel.
    const taken = await db.prepare("SELECT 1 FROM teams WHERE workspace_id = ? AND (name = ? OR channel_id = ?)")
      .bind(workspaceId, name, input.data.channelId ?? "").first();
    if (taken) return apiError(context, "CONFLICT", "이미 등록된 팀 이름이나 채널입니다.");

    let channelId: string;
    try {
      if (input.data.channelId) {
        channelId = input.data.channelId;
        const info = await callSlack(send, bot.token, "conversations.info", { channel: channelId });
        if (!info.ok) return info.error === "channel_not_found" ? invalid(context, "channelId", "Slack 채널을 찾을 수 없습니다.") : slackFailure(context, "conversations.info", info);
        const channel = info.body.channel ?? {};
        // Only an official public channel of this workspace: no DM, group DM, private, archived or shared channel.
        if (channel.is_channel !== true || channel.is_private !== false || channel.is_archived === true || channel.is_im || channel.is_mpim
          || channel.is_ext_shared || channel.is_shared) {
          return invalid(context, "channelId", "공개된 공식 채널만 지정할 수 있습니다.");
        }
        if (channel.is_member !== true) {
          const joined = await callSlack(send, bot.token, "conversations.join", { channel: channelId });
          if (!joined.ok) return slackFailure(context, "conversations.join", joined);
        }
      } else {
        const created = await callSlack(send, bot.token, "conversations.create", { name: channelName(course.name, name), is_private: "false" });
        if (!created.ok) {
          if (created.error === "name_taken") return apiError(context, "CONFLICT", "같은 이름의 Slack 채널이 있습니다. 기존 채널로 지정하세요.");
          if (created.error.startsWith("invalid_name")) return invalid(context, "name", "Slack 채널 이름으로 만들 수 없습니다. 기존 채널로 지정하세요.");
          return slackFailure(context, "conversations.create", created);
        }
        const id = slackChannelIdSchema.safeParse(created.body.channel?.id);
        if (!id.success) return slackFailure(context, "conversations.create", { error: "unexpected_response" });
        channelId = id.data;
      }
    } catch {
      return slackFailure(context, "conversations", { error: "network" });
    }

    const team: TeamRow = { id: `team_${crypto.randomUUID()}`, course_id: courseId, workspace_id: workspaceId, channel_id: channelId, name, collection_status: "inactive" };
    try {
      await db.batch([
        db.prepare("INSERT INTO teams (id, course_id, workspace_id, channel_id, name, collection_status) VALUES (?, ?, ?, ?, ?, 'inactive')")
          .bind(team.id, team.course_id, team.workspace_id, team.channel_id, team.name),
        audit(context, { action: "team.create", targetType: "team", targetId: team.id, result: "succeeded" }, now),
      ]);
    } catch (error) {
      if (isUniqueViolation(error)) return apiError(context, "CONFLICT", "이미 등록된 팀 이름이나 채널입니다.");
      throw error;
    }
    return context.json(toTeam(team), 201);
  });

  routes.get("/teams/:teamId", async context => {
    const parsed = params(context);
    if (!parsed.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { teamId } = parsed.data;
    const team = await owned<TeamRow>(context, "team", teamId);
    await audit(context, { action: "team.read", targetType: "team", targetId: teamId, result: team ? "succeeded" : "denied" }, now).run();
    if (!team) return notFound(context);
    return context.json(toTeam(team), 200);
  });

  /**
   * Deletes a team registered by mistake. Only an unused team qualifies: no students, no consent records and never
   * collected, so no consent history, collected data or result can lose its team. The Slack channel is left as it is.
   */
  routes.delete("/teams/:teamId", async context => {
    const parsed = params(context);
    if (!parsed.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { teamId } = parsed.data;
    const db = context.env.DB;
    const team = await owned<TeamRow>(context, "team", teamId);
    if (!team) {
      await audit(context, { action: "team.delete", targetType: "team", targetId: teamId, result: "denied" }, now).run();
      return notFound(context);
    }
    const used = team.collection_status !== "inactive" || await db.prepare(`SELECT 1 WHERE
      EXISTS (SELECT 1 FROM team_members WHERE team_id = ?1) OR EXISTS (SELECT 1 FROM consents WHERE team_id = ?1)
      OR EXISTS (SELECT 1 FROM consent_history WHERE team_id = ?1) OR EXISTS (SELECT 1 FROM consent_confirmations WHERE team_id = ?1)
      OR EXISTS (SELECT 1 FROM collection_windows WHERE team_id = ?1)`).bind(teamId).first();
    if (used) return apiError(context, "CONFLICT", "학생이 배정됐거나 동의·수집 기록이 있는 팀은 지울 수 없습니다.");
    await db.batch([
      // team_data_init made this version row with the team; an unused team's row has nothing to keep.
      db.prepare("DELETE FROM team_data_versions WHERE team_id = ?").bind(teamId),
      db.prepare("DELETE FROM teams WHERE id = ? AND collection_status = 'inactive'").bind(teamId),
      audit(context, { action: "team.delete", targetType: "team", targetId: teamId, result: "succeeded" }, now),
    ]);
    return context.json({ teamId, deleted: true } satisfies DeleteTeamResponse, 200);
  });

  /**
   * Statements that link a student to an active Slack user of the workspace, or the error Response.
   * Empty when the student already has exactly this account.
   */
  async function slackLink(context: Context<SlackEnv>, courseId: string, workspaceId: string, studentId: string, slackUserId: string) {
    const db = context.env.DB;
    const mapped = await db.prepare("SELECT slack_user_id FROM student_slack_mappings WHERE student_id = ?").bind(studentId).first<{ slack_user_id: string }>();
    if (mapped) return mapped.slack_user_id === slackUserId ? [] : apiError(context, "CONFLICT", "이미 다른 Slack 계정에 연결된 학생입니다.");
    const other = await db.prepare("SELECT 1 FROM student_slack_mappings WHERE course_id = ? AND workspace_id = ? AND slack_user_id = ?")
      .bind(courseId, workspaceId, slackUserId).first();
    if (other) return apiError(context, "CONFLICT", "이 Slack 계정은 수업의 다른 학생에 연결되어 있습니다.");
    const bot = await slackBot(context, workspaceId);
    if (!bot || bot.workspaceId !== workspaceId) return slackNotConnected(context);
    let user;
    try {
      user = await callSlack(send, bot.token, "users.info", { user: slackUserId });
    } catch {
      return slackFailure(context, "users.info", { error: "network" });
    }
    if (!user.ok) return user.error === "user_not_found" ? invalid(context, "slackUserId", "Slack 사용자를 찾을 수 없습니다.") : slackFailure(context, "users.info", user);
    const profile = user.body.user ?? {};
    if (profile.deleted === true || profile.is_bot === true || profile.team_id !== bot.slackTeamId) {
      return invalid(context, "slackUserId", "이 workspace의 활성 사용자만 연결할 수 있습니다.");
    }
    return [
      db.prepare("INSERT INTO slack_users (workspace_id, slack_user_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(workspaceId, slackUserId),
      db.prepare(`INSERT INTO student_slack_mappings (student_id, course_id, workspace_id, slack_user_id) VALUES (?, ?, ?, ?)
        ON CONFLICT (student_id) DO NOTHING`).bind(studentId, courseId, workspaceId, slackUserId),
    ];
  }

  // Placement no longer needs a Slack account; one given here is linked in the same step (older clients).
  routes.put("/teams/:teamId/members/:studentId", async context => {
    const path = teamStudentParamsSchema.safeParse({ teamId: context.req.param("teamId"), studentId: context.req.param("studentId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const input = await parseBody(context, setTeamMemberSchema);
    if (input.error) return input.error;
    const { teamId, studentId } = path.data;
    const { workspaceId, slackUserId } = input.data;
    const db = context.env.DB;
    const team = await owned<TeamRow>(context, "team", teamId);
    const student = await owned<{ course_id: string }>(context, "student", studentId);
    if (!team || !student || student.course_id !== team.course_id) {
      await audit(context, { action: "team.member_set", targetType: "student", targetId: studentId, result: "denied" }, now).run();
      return notFound(context);
    }
    if (workspaceId !== team.workspace_id) return invalid(context, "workspaceId", "팀의 workspace와 다릅니다.");
    const link = slackUserId ? await slackLink(context, team.course_id, workspaceId, studentId, slackUserId) : [];
    if (link instanceof Response) return link;
    // A student is in one team per course, so placing a student of another team moves it (teams change mid-project).
    const from = await db.prepare("SELECT team_id FROM team_members WHERE student_id = ? AND course_id = ? AND team_id <> ?")
      .bind(studentId, team.course_id, teamId).first<{ team_id: string }>();
    // The consent moves with the student: per ADR-0002 it belongs to the course, not the team. An UPDATE, not a
    // DELETE: the audit trigger records the grant under the new team, and the old team's collected messages stay
    // (a deleted consent row counts as a withdrawal and erases them). The confirmation of the current grant follows
    // it, so the student need not re-confirm. ponytail: consent rows are keyed by team until the normalization issue.
    const move = from ? [
      db.prepare("UPDATE consents SET team_id = ?1 WHERE team_id = ?2 AND student_id = ?3").bind(teamId, from.team_id, studentId),
      db.prepare(`UPDATE consent_confirmations SET team_id = ?1, consent_history_id = (SELECT MAX(id) FROM consent_history WHERE team_id = ?1 AND student_id = ?3)
        WHERE team_id = ?2 AND student_id = ?3 AND consent_history_id = (SELECT MAX(id) FROM consent_history WHERE team_id = ?2 AND student_id = ?3)
          AND EXISTS (SELECT 1 FROM consents WHERE team_id = ?1 AND student_id = ?3)`).bind(teamId, from.team_id, studentId),
      db.prepare("DELETE FROM team_members WHERE team_id = ? AND student_id = ?").bind(from.team_id, studentId),
    ] : [];
    try {
      await db.batch([
        ...link,
        ...move,
        // Only a repeat of this placement is a no-op; a student already in another team of the course (a concurrent
        // move read the same old team) violates team_members_course_student_unique and rolls the batch back.
        db.prepare("INSERT INTO team_members (team_id, student_id, course_id, workspace_id) VALUES (?, ?, ?, ?) ON CONFLICT (team_id, student_id) DO NOTHING")
          .bind(teamId, studentId, team.course_id, workspaceId),
        audit(context, { action: "team.member_set", targetType: "student", targetId: studentId, result: "succeeded" }, now),
      ]);
    } catch (error) {
      if (isUniqueViolation(error) && String(error).includes("team_members")) return apiError(context, "CONFLICT", "학생의 팀이 그사이 바뀌었습니다. 다시 조회하세요.");
      if (isUniqueViolation(error)) return apiError(context, "CONFLICT", "이 Slack 계정은 수업의 다른 학생에 연결되어 있습니다.");
      throw error;
    }
    const mapped = await db.prepare("SELECT slack_user_id FROM student_slack_mappings WHERE student_id = ?").bind(studentId).first<{ slack_user_id: string }>();
    return context.json({ teamId, studentId, courseId: team.course_id, workspaceId, slackUserId: mapped?.slack_user_id ?? null } satisfies TeamMember, 200);
  });

  /**
   * Takes a student out of a team placed by mistake (to move one, PUT it into the new team). Only while nothing hangs on the placement:
   * the team never collected, and this student has no consent, QR or inquiry record in it.
   */
  routes.delete("/teams/:teamId/members/:studentId", async context => {
    const path = teamStudentParamsSchema.safeParse({ teamId: context.req.param("teamId"), studentId: context.req.param("studentId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { teamId, studentId } = path.data;
    const db = context.env.DB;
    const team = await owned<TeamRow>(context, "team", teamId);
    const student = await owned<{ course_id: string }>(context, "student", studentId);
    if (!team || !student || student.course_id !== team.course_id) {
      await audit(context, { action: "team.member_remove", targetType: "student", targetId: studentId, result: "denied" }, now).run();
      return notFound(context);
    }
    // The same check guards the DELETE itself, so a record written in between still keeps the placement.
    const recorded = `(SELECT collection_status FROM teams WHERE id = ?1) <> 'inactive'
      OR EXISTS (SELECT 1 FROM collection_windows WHERE team_id = ?1)
      OR EXISTS (SELECT 1 FROM consents WHERE team_id = ?1 AND student_id = ?2) OR EXISTS (SELECT 1 FROM consent_history WHERE team_id = ?1 AND student_id = ?2)
      OR EXISTS (SELECT 1 FROM consent_confirmations WHERE team_id = ?1 AND student_id = ?2) OR EXISTS (SELECT 1 FROM inquiries WHERE team_id = ?1 AND student_id = ?2)
      OR EXISTS (SELECT 1 FROM inquiry_tickets WHERE team_id = ?1 AND student_id = ?2) OR EXISTS (SELECT 1 FROM inquiry_effects WHERE team_id = ?1 AND student_id = ?2)`;
    const [removed] = await db.batch([
      db.prepare(`DELETE FROM team_members WHERE team_id = ?1 AND student_id = ?2 AND NOT (${recorded})`).bind(teamId, studentId),
    ]);
    if (!removed!.meta.changes && await db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND student_id = ?").bind(teamId, studentId).first()) {
      return apiError(context, "CONFLICT", "동의·수집 기록이 있는 학생은 팀에서 뺄 수 없습니다.");
    }
    await audit(context, { action: "team.member_remove", targetType: "student", targetId: studentId, result: "succeeded" }, now).run();
    return context.json({ teamId, studentId, removed: true } satisfies RemoveTeamMemberResponse, 200);
  });

  routes.put("/students/:studentId/slack", async context => {
    const studentId = studentIdSchema.safeParse(context.req.param("studentId"));
    if (!studentId.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const input = await parseBody(context, linkStudentSlackSchema);
    if (input.error) return input.error;
    const { workspaceId, slackUserId } = input.data;
    const db = context.env.DB;
    const student = await owned<{ course_id: string }>(context, "student", studentId.data);
    if (!student) {
      await audit(context, { action: "student.slack_link", targetType: "student", targetId: studentId.data, result: "denied" }, now).run();
      return notFound(context);
    }
    // A placed student's account must come from the workspace of the team's channel.
    if (await db.prepare("SELECT 1 FROM team_members WHERE student_id = ? AND workspace_id <> ?").bind(studentId.data, workspaceId).first()) {
      return invalid(context, "workspaceId", "팀의 workspace와 다릅니다.");
    }
    const link = await slackLink(context, student.course_id, workspaceId, studentId.data, slackUserId);
    if (link instanceof Response) return link;
    try {
      await db.batch([...link, audit(context, { action: "student.slack_link", targetType: "student", targetId: studentId.data, result: "succeeded" }, now)]);
    } catch (error) {
      if (isUniqueViolation(error) && String(error).includes("team_members")) return apiError(context, "CONFLICT", "학생의 팀이 그사이 바뀌었습니다. 다시 조회하세요.");
      if (isUniqueViolation(error)) return apiError(context, "CONFLICT", "이 Slack 계정은 수업의 다른 학생에 연결되어 있습니다.");
      throw error;
    }
    return context.json({ studentId: studentId.data, workspaceId, slackUserId } satisfies StudentSlackLink, 200);
  });

  routes.get("/teams/:teamId/members", async context => {
    const parsed = params(context);
    if (!parsed.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    if (!await owned(context, "team", parsed.data.teamId)) return notFound(context);
    const { results } = await context.env.DB.prepare(MEMBERS_SQL).bind(parsed.data.teamId).all<MemberRow>();
    return context.json({ members: results.map(toMember) }, 200);
  });

  // Live Slack check so #8 sees new members, leavers and lost bot access. Reads membership only, never messages.
  routes.get("/teams/:teamId/membership", async context => {
    const parsed = params(context);
    if (!parsed.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const team = await owned<TeamRow>(context, "team", parsed.data.teamId);
    if (!team) return notFound(context);
    const membership = await liveMembership(context, team, send, now);
    return membership instanceof Response ? membership : context.json(membership, 200);
  });

  routes.post("/teams/:teamId/invite", async context => {
    const parsed = params(context);
    if (!parsed.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const input = await parseBody(context, inviteTeamSchema);
    if (input.error) return input.error;
    const { teamId } = parsed.data;
    const { studentId } = input.data;
    const team = await owned<TeamRow>(context, "team", teamId);
    const student = await owned<{ course_id: string }>(context, "student", studentId);
    if (!team || !student || student.course_id !== team.course_id) return notFound(context);
    const answer = async (status: InviteTeamResponse["status"]) => {
      await audit(context, { action: "team.invite", targetType: "student", targetId: studentId, result: "succeeded" }, now).run();
      return context.json({ teamId, studentId, status } satisfies InviteTeamResponse, 200);
    };
    const mapping = await context.env.DB.prepare(`SELECT s.slack_user_id, m.team_id FROM student_slack_mappings s
      LEFT JOIN team_members m ON m.student_id = s.student_id AND m.team_id = ? WHERE s.student_id = ?`)
      .bind(teamId, studentId).first<{ slack_user_id: string; team_id: string | null }>();
    // No Slack account mapped yet: workspace invites need a Slack admin, so the professor invites by hand.
    if (!mapping) return answer("manual_invite_required");
    if (!mapping.team_id) return apiError(context, "CONFLICT", "먼저 팀 멤버로 등록하세요.");
    const bot = await slackBot(context, team.workspace_id);
    if (!bot || bot.workspaceId !== team.workspace_id) return slackNotConnected(context);
    let invited;
    try {
      invited = await callSlack(send, bot.token, "conversations.invite", { channel: team.channel_id, users: mapping.slack_user_id });
    } catch {
      return slackFailure(context, "conversations.invite", { error: "network" });
    }
    if (invited.ok) return answer("invited");
    if (invited.error === "already_in_channel") return answer("already_member");
    if (manualInviteErrors.has(invited.error)) return answer("manual_invite_required");
    if (invited.error === "not_in_channel") return apiError(context, "CHANNEL_MEMBERSHIP_REQUIRED", "봇이 채널에 없습니다. 봇을 채널에 다시 초대하세요.");
    return slackFailure(context, "conversations.invite", invited);
  });

  return routes;
}
