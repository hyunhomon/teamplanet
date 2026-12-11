import { Hono, type Context } from "hono";
import {
  slackTeamIdSchema, slackUserIdSchema, type SlackConnection, type SlackInstallOutcome, type SlackUser,
} from "@teamplanet/contracts";
import { callSlack, openToken, sealToken, slackErrorCode, type SlackFetch, type SlackResult } from "@teamplanet/collection";
import { iso, randomToken, sessionProfessor, sessionToken, sha256 } from "./auth";
import { apiError } from "./errors";
import type { ProtectedEnv } from "./guard";

// Moved to @teamplanet/collection for the consumer (#12); re-exported for existing API imports.
export { callSlack, openToken, sealToken, type SlackFetch, type SlackResult };

/**
 * Bot scopes checked against docs.slack.dev on 2026-10-28, public channels only:
 * conversations.create/invite (channels:manage), .join (channels:join), .info/.members (channels:read),
 * .history/.replies + message.channels events (channels:history), files.info (files:read), users.info (users:read).
 * Keep in sync with apps/api/slack-manifest.json (a test compares them).
 */
export const slackBotScopes = [
  "channels:history", "channels:join", "channels:manage", "channels:read", "files:read", "users:read",
] as const;
export type SlackBindings = { SLACK_CLIENT_ID?: string; SLACK_CLIENT_SECRET?: string; SLACK_TOKEN_KEY?: string };
export type SlackEnv = { Bindings: ProtectedEnv["Bindings"] & SlackBindings; Variables: ProtectedEnv["Variables"] };
type Env = SlackEnv;

const STATE_TTL_MS = 10 * 60_000;
// Errors meaning our stored bot token no longer works: the app was uninstalled or the token revoked.
const revokedErrors = new Set(["token_revoked", "invalid_auth", "account_inactive", "token_expired", "not_authed"]);


const missingScopes = (granted: string | null | undefined) => {
  const have = new Set((granted ?? "").split(",").map(scope => scope.trim()));
  return slackBotScopes.filter(scope => !have.has(scope));
};

type Grant = { token: string; scope: string; botUserId: string; appId: string; teamId: string; teamName: string; installerId: string };
function parseGrant(body: unknown): Grant | null {
  // Untrusted JSON: every field used below is checked before it is trusted.
  const b = body as Record<string, any> | null;
  if (!b || b.ok !== true || b.token_type !== "bot" || b.is_enterprise_install === true) return null;
  if (typeof b.access_token !== "string" || !b.access_token.startsWith("xoxb-") || typeof b.app_id !== "string") return null;
  if (!slackTeamIdSchema.safeParse(b.team?.id).success || typeof b.team?.name !== "string" || !b.team.name.trim()) return null;
  if (!slackUserIdSchema.safeParse(b.bot_user_id).success || !slackUserIdSchema.safeParse(b.authed_user?.id).success) return null;
  return {
    token: b.access_token, scope: typeof b.scope === "string" ? b.scope : "", botUserId: b.bot_user_id, appId: b.app_id,
    teamId: b.team.id, teamName: b.team.name.trim().slice(0, 200), installerId: b.authed_user.id,
  };
}

type InstallationRow = { id: string; slack_team_id: string; team_name: string; scopes: string; token_ciphertext: string | null; installed_at: number };

// Existing teams keep their original connection even if their professor did not install it.
const accessibleInstallation = `(i.installed_by_professor_id = ? OR EXISTS (
  SELECT 1 FROM teams t JOIN courses c ON c.id = t.course_id
  WHERE t.workspace_id = i.workspace_id AND c.professor_id = ?
))`;

export function slackRoutes(now: () => number, send: SlackFetch) {
  const routes = new Hono<Env>();
  // The web app forwards /v1/* with the original URL, so this is the public callback registered in the manifest.
  const callbackUrl = (context: Context<Env>) => new URL("/v1/slack/oauth/callback", context.req.url).toString();
  const back = (context: Context<Env>, outcome: SlackInstallOutcome) =>
    context.redirect(new URL(`/workspace?slack=${outcome}`, context.req.url).toString(), 302);

  routes.get("/slack/install", async context => {
    const { SLACK_CLIENT_ID: clientId, SLACK_CLIENT_SECRET: secret, SLACK_TOKEN_KEY: key } = context.env;
    if (!clientId || !secret || !key) return apiError(context, "SLACK_UNAVAILABLE", "Slack 연결이 설정되지 않았습니다.");
    const db = context.env.DB;
    const state = randomToken();
    const at = now();
    await db.batch([
      db.prepare("DELETE FROM slack_oauth_states WHERE expires_at <= ?").bind(at),
      db.prepare("INSERT INTO slack_oauth_states (state_hash, session_hash, professor_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
        .bind(await sha256(state), await sha256(sessionToken(context)!), context.get("professor").id, at, at + STATE_TTL_MS),
    ]);
    const authorize = new URL("https://slack.com/oauth/v2/authorize");
    authorize.search = new URLSearchParams({
      client_id: clientId, scope: slackBotScopes.join(","), redirect_uri: callbackUrl(context), state,
    }).toString();
    return context.redirect(authorize.toString(), 302);
  });

  // Self-authenticated (see guard.ts): the state must be unused, unexpired and minted for this very session.
  routes.get("/slack/oauth/callback", async context => {
    const db = context.env.DB;
    const at = now();
    const { state, code, error } = context.req.query();
    const token = sessionToken(context);
    const session = await sessionProfessor(db, token, at);
    if (!state || !token || !session) return back(context, "invalid_state");
    const consumed = await db.prepare(`UPDATE slack_oauth_states SET consumed_at = ?
      WHERE state_hash = ? AND session_hash = ? AND professor_id = ? AND consumed_at IS NULL AND expires_at > ? RETURNING professor_id`)
      .bind(at, await sha256(state), await sha256(token), session.professor.id, at).first();
    if (!consumed) return back(context, "invalid_state");
    if (error || !code) return back(context, "cancelled"); // Slack sends error=access_denied when the installer cancels.

    const { SLACK_CLIENT_ID: clientId, SLACK_CLIENT_SECRET: secret, SLACK_TOKEN_KEY: key } = context.env;
    if (!clientId || !secret || !key) return back(context, "failed");
    let grant: Grant | null = null;
    try {
      const response = await send("https://slack.com/api/oauth.v2.access", {
        method: "POST",
        headers: { Authorization: `Basic ${btoa(`${clientId}:${secret}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, redirect_uri: callbackUrl(context) }).toString(),
      });
      const body = await response.json().catch(() => null);
      grant = response.ok ? parseGrant(body) : null;
      if (!grant) console.error("slack.oauth_exchange_failed", slackErrorCode(body));
    } catch {
      console.error("slack.oauth_exchange_failed", "network");
    }
    if (!grant) return back(context, "failed");

    const professorId = session.professor.id;
    const previous = await db.prepare(`SELECT w.id, i.installed_by_professor_id FROM workspaces w
      LEFT JOIN slack_installations i ON i.workspace_id = w.id WHERE w.slack_team_id = ?`)
      .bind(grant.teamId).first<{ id: string; installed_by_professor_id: string | null }>();
    const workspaceId = previous?.id ?? `workspace_${crypto.randomUUID()}`;
    const encryptedToken = await sealToken(key, workspaceId, grant.token);
    // Recheck ownership inside the batch. Concurrent callbacks can neither replace someone else's
    // installation nor connect two workspaces to the same account.
    const [, installation] = await db.batch([
      db.prepare(`INSERT INTO workspaces (id, slack_team_id, created_at) SELECT ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM slack_installations WHERE installed_by_professor_id = ?)
        ON CONFLICT (slack_team_id) DO NOTHING`).bind(workspaceId, grant.teamId, at, professorId),
      db.prepare(`INSERT INTO slack_installations (workspace_id, team_name, app_id, bot_user_id, scopes, token_ciphertext,
          installed_by_slack_user_id, installed_by_professor_id, installed_at, revoked_at)
        SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, NULL FROM workspaces
        WHERE id = ? AND slack_team_id = ?
        AND NOT EXISTS (SELECT 1 FROM slack_installations WHERE installed_by_professor_id = ? AND workspace_id <> ?)
        ON CONFLICT (workspace_id) DO UPDATE SET team_name = excluded.team_name, app_id = excluded.app_id,
          bot_user_id = excluded.bot_user_id, scopes = excluded.scopes, token_ciphertext = excluded.token_ciphertext,
          installed_by_slack_user_id = excluded.installed_by_slack_user_id, installed_at = excluded.installed_at, revoked_at = NULL
        WHERE slack_installations.installed_by_professor_id = excluded.installed_by_professor_id`)
        .bind(grant.teamName, grant.appId, grant.botUserId, grant.scope, encryptedToken,
          grant.installerId, professorId, at, workspaceId, grant.teamId, professorId, workspaceId),
      db.prepare(`INSERT INTO audit_events (actor_professor_id, action, target_type, target_id, result, recorded_at)
        VALUES (?, 'slack.install', 'workspace', ?, CASE WHEN changes() = 1 THEN 'succeeded' ELSE 'denied' END, ?)`)
        .bind(professorId, workspaceId, now()),
    ]);
    if (!installation?.meta.changes) return back(context, "workspace_mismatch");
    if (missingScopes(grant.scope).length) return back(context, "insufficient_scope");
    return back(context, previous?.installed_by_professor_id ? "reinstalled" : "installed");
  });

  // Live check with auth.test only: it reads no messages or files, so it never backfills before consent.
  routes.get("/slack/connection", async context => {
    const db = context.env.DB;
    const professorId = context.get("professor").id;
    const row = await db.prepare(`SELECT w.id, w.slack_team_id, i.team_name, i.scopes, i.token_ciphertext, i.installed_at
      FROM slack_installations i JOIN workspaces w ON w.id = i.workspace_id
      WHERE ${accessibleInstallation}
      ORDER BY i.installed_by_professor_id = ? DESC, w.id LIMIT 1`).bind(professorId, professorId, professorId).first<InstallationRow>();
    if (!row) return context.json({ status: "not_connected", workspace: null, missingScopes: [] } satisfies SlackConnection, 200);
    const workspace = { id: row.id, slackTeamId: row.slack_team_id, name: row.team_name, installedAt: iso(row.installed_at) };
    if (!row.token_ciphertext) return context.json({ status: "revoked", workspace, missingScopes: [] } satisfies SlackConnection, 200);
    const unavailable = () => apiError(context, "SLACK_UNAVAILABLE", "Slack 연결 상태를 확인하지 못했습니다.", { retryable: true });
    const key = context.env.SLACK_TOKEN_KEY;
    if (!key) return unavailable();

    let response: Response;
    try {
      const token = await openToken(key, row.id, row.token_ciphertext);
      response = await send("https://slack.com/api/auth.test", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    } catch {
      console.error("slack.connection_check_failed", "network_or_key");
      return unavailable();
    }
    const body = await response.json().catch(() => null) as { ok?: boolean } | null;
    if (body?.ok !== true) {
      const code = slackErrorCode(body);
      if (!revokedErrors.has(code)) {
        console.error("slack.connection_check_failed", code);
        return unavailable();
      }
      await db.prepare("UPDATE slack_installations SET token_ciphertext = NULL, revoked_at = ? WHERE workspace_id = ? AND token_ciphertext = ?")
        .bind(now(), row.id, row.token_ciphertext).run();
      return context.json({ status: "revoked", workspace, missingScopes: [] } satisfies SlackConnection, 200);
    }
    // Slack reports the token's current scopes on every Web API response.
    const missing = missingScopes(response.headers.get("x-oauth-scopes") ?? row.scopes);
    return context.json({ status: missing.length ? "insufficient_scope" : "connected", workspace, missingScopes: missing } satisfies SlackConnection, 200);
  });

  // users.list (users:read) for choosing and name-matching student accounts; reads no messages, returns no emails.
  routes.get("/slack/users", async context => {
    let bot: SlackBot | null;
    try { bot = await slackBot(context); } catch { return slackFailure(context, "users.list", { error: "token" }); }
    if (!bot) return slackNotConnected(context);
    const users: SlackUser[] = [];
    let cursor = "";
    // ponytail: stops after 10 pages (2,000 people); a class workspace is far smaller.
    for (let page = 0; page < 10; page++) {
      let result: SlackResult;
      try {
        result = await callSlack(send, bot.token, "users.list", { limit: "200", ...(cursor ? { cursor } : {}) });
      } catch {
        return slackFailure(context, "users.list", { error: "network" });
      }
      if (!result.ok) return slackFailure(context, "users.list", result);
      for (const member of Array.isArray(result.body.members) ? result.body.members : []) {
        const id = slackUserIdSchema.safeParse(member?.id);
        if (!id.success || member.deleted === true || member.is_bot === true || member.team_id !== bot.slackTeamId) continue;
        const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 200) : "";
        users.push({ id: id.data, displayName: text(member.profile?.display_name), realName: text(member.profile?.real_name ?? member.real_name) });
      }
      cursor = typeof result.body.response_metadata?.next_cursor === "string" ? result.body.response_metadata.next_cursor : "";
      if (!cursor) break;
    }
    return context.json({ workspaceId: bot.workspaceId, users }, 200);
  });

  return routes;
}

export type SlackBot = { workspaceId: string; slackTeamId: string; botUserId: string; token: string };
/** The session's bot for the selected workspace, or its preferred connected workspace. */
export async function slackBot(context: Context<SlackEnv>, workspaceId?: string): Promise<SlackBot | null> {
  const key = context.env.SLACK_TOKEN_KEY;
  const professorId = context.get("professor").id;
  const row = await context.env.DB.prepare(`SELECT w.id, w.slack_team_id, i.bot_user_id, i.token_ciphertext
    FROM slack_installations i JOIN workspaces w ON w.id = i.workspace_id
    WHERE (? IS NULL OR w.id = ?) AND ${accessibleInstallation}
    ORDER BY i.installed_by_professor_id = ? DESC, w.id LIMIT 1`)
    .bind(workspaceId ?? null, workspaceId ?? null, professorId, professorId, professorId)
    .first<{ id: string; slack_team_id: string; bot_user_id: string; token_ciphertext: string | null }>();
  if (!row?.token_ciphertext || !key) return null;
  return { workspaceId: row.id, slackTeamId: row.slack_team_id, botUserId: row.bot_user_id, token: await openToken(key, row.id, row.token_ciphertext) };
}

/** Common answer for a Slack failure the route does not handle itself. Never echoes Slack bodies. */
export function slackFailure(context: Context, method: string, result: { error: string; retryAfter?: number }) {
  if (result.error === "ratelimited") {
    return apiError(context, "RATE_LIMITED", "Slack 요청이 많습니다. 잠시 후 다시 시도하세요.", { retryable: true, retryAfterSeconds: result.retryAfter ?? 30 });
  }
  console.error("slack.call_failed", method, result.error);
  if (revokedErrors.has(result.error)) return apiError(context, "SLACK_UNAVAILABLE", "Slack 연결을 다시 확인하세요.");
  return apiError(context, "SLACK_UNAVAILABLE", "Slack 요청을 처리하지 못했습니다.", { retryable: true });
}
export const slackNotConnected = (context: Context) => apiError(context, "SLACK_UNAVAILABLE", "Slack을 먼저 연결하세요.");
