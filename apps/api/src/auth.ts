import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { D1Database } from "@cloudflare/workers-types";
import {
  otpRequestSchema, otpVerifySchema, passwordLoginSchema, passwordOtpVerifySchema, passwordSetupSchema,
  type PasswordSetupPurpose, type Professor,
} from "@teamplanet/contracts";
import { apiError, parseBody } from "./errors";
import { defaultMailer, otpUsesLocalLog, type MailBindings, type Mailer } from "./mailer";
import { hashPassword, matchesPassword } from "./password";

/** Operating defaults decided in #2. Fixture values in @teamplanet/contracts are not policy. */
export const authPolicy = {
  otpTtlMs: 5 * 60_000,
  resendCooldownMs: 60_000,
  maxRequestsPerHour: 5,
  maxVerifyAttempts: 5,
  sessionTtlMs: 8 * 60 * 60_000,
  // Every OTP request takes at least this long, independent of the recipient.
  minRequestMs: 1_000,
  // Challenge rows hold typed emails; keep them only past the rate-limit window.
  challengeRetentionMs: 24 * 60 * 60_000,
};
export type AuthPolicy = typeof authPolicy;
export const passwordLoginPolicy = { maxAttempts: 8, windowMs: 15 * 60_000 };
export type AuthDeps = {
  now: () => number;
  sleep: (ms: number) => Promise<unknown>;
  policy: AuthPolicy;
  mailer: (env: MailBindings, url: URL) => Mailer | null;
  // Tests can capture background delivery; production uses the Worker's waitUntil.
  defer?: (task: Promise<void>) => void;
};
export const defaultAuthDeps: AuthDeps = {
  now: Date.now, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), policy: authPolicy, mailer: defaultMailer,
};

type Env = { Bindings: { DB: D1Database } & MailBindings };
const COOKIE = "teamplanet_session"; // sent as __Host-teamplanet_session via prefix "host"
const HOUR_MS = 60 * 60_000;
const PASSWORD_SETUP_TTL_MS = 10 * 60_000;

export const encoder = new TextEncoder();
export async function sha256(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}
function randomCode() {
  const value = new Uint32Array(1);
  // Rejection sampling keeps all 1,000,000 codes equally likely.
  do crypto.getRandomValues(value); while (value[0]! >= 4_294_000_000);
  return String(value[0]! % 1_000_000).padStart(6, "0");
}
export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
export const iso = (ms: number) => new Date(ms).toISOString();


type SessionRow = { id: string; email: string; created_at: number; expires_at: number };
/** Resolves the professor for a session token; #3 builds its ownership guard on this. */
export async function sessionProfessor(db: D1Database, token: string | undefined, now: number) {
  if (!token) return null;
  const row = await db.prepare(`SELECT p.id, p.email, p.created_at, s.expires_at FROM auth_sessions s
    JOIN professors p ON p.id = s.professor_id
    WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?`).bind(await sha256(token), now).first<SessionRow>();
  if (!row) return null;
  const professor: Professor = { id: row.id, email: row.email, createdAt: iso(row.created_at) };
  return { professor, expiresAt: iso(row.expires_at) };
}
export const sessionToken = (context: Context) => getCookie(context, COOKIE, "host");

export function authRoutes(deps: AuthDeps = defaultAuthDeps) {
  const { policy } = deps;
  const routes = new Hono<Env>();

  routes.post("/otp/request", async context => {
    const input = await parseBody(context, otpRequestSchema);
    if (input.error) return input.error;
    const [response] = await Promise.all([requestOtp(context, input.data.email), deps.sleep(policy.minRequestMs)]);
    return response;
  });

  async function requestOtp(context: Context<Env>, email: string) {
    let mailer: Mailer | null;
    try { mailer = deps.mailer(context.env, new URL(context.req.url)); if (!mailer) throw new Error("MAIL_NOT_CONFIGURED"); }
    catch {
      // Configuration is service-wide.
      return apiError(context, "EMAIL_DELIVERY_UNAVAILABLE", "인증 메일 서비스가 설정되지 않았습니다.", { retryable: true });
    }
    const db = context.env.DB;
    const now = deps.now();
    await db.prepare("DELETE FROM auth_challenges WHERE created_at < ?").bind(now - policy.challengeRetentionMs).run();
    const professor = await db.prepare("SELECT id FROM professors WHERE email = ?").bind(email).first<{ id: string }>();
    const challengeId = `challenge_${crypto.randomUUID()}`;
    const code = randomCode();
    // Registered or not, the same atomic cooldown/hourly limit applies.
    const inserted = await db.prepare(`INSERT INTO auth_challenges (id, email, professor_id, code_hash, created_at, expires_at, permits_signup)
      SELECT ?, ?, ?, ?, ?, ?, 1
      WHERE NOT EXISTS (SELECT 1 FROM auth_challenges WHERE email = ? AND created_at > ?)
      AND (SELECT COUNT(*) FROM auth_challenges WHERE email = ? AND created_at > ?) < ?`).bind(
      challengeId, email, professor?.id ?? null, await sha256(`${challengeId}:${code}`), now, now + policy.otpTtlMs,
      email, now - policy.resendCooldownMs, email, now - HOUR_MS, policy.maxRequestsPerHour,
    ).run();
    if (!inserted.meta.changes) {
      const recent = (await db.prepare(`SELECT COUNT(*) AS count, MIN(created_at) AS oldest, MAX(created_at) AS latest
        FROM auth_challenges WHERE email = ? AND created_at > ?`).bind(email, now - HOUR_MS).first<{ count: number; oldest: number; latest: number }>())!;
      const retryAt = Math.max(recent.latest + policy.resendCooldownMs, recent.count >= policy.maxRequestsPerHour ? recent.oldest + HOUR_MS : 0);
      return apiError(context, "RATE_LIMITED", "잠시 후 다시 시도하세요.", {
        retryable: true, retryAfterSeconds: Math.max(1, Math.ceil((retryAt - now) / 1000)),
      });
    }
    const delivery = (async () => {
      try { await mailer({ to: email, code, challengeId, expiresAt: new Date(now + policy.otpTtlMs) }); }
      catch (error) {
        // Keep the row for throttling while invalidating the code for both signup and login.
        await db.prepare("UPDATE auth_challenges SET professor_id = NULL, permits_signup = 0 WHERE id = ? AND consumed_at IS NULL").bind(challengeId).run();
        const reason = error instanceof Error && /^EMAIL_PROVIDER_STATUS_\d{3}$/.test(error.message)
          ? error.message : "EMAIL_PROVIDER_UNAVAILABLE";
        console.error("auth.email_delivery_failed", reason);
      }
    })();
    if (deps.defer) deps.defer(delivery);
    else {
      // app.request() tests have no execution context; real Worker requests always do.
      let background = false;
      try { context.executionCtx.waitUntil(delivery); background = true; } catch {}
      if (!background) await delivery;
    }
    // 202 acknowledges a request, not delivery. Recipient-specific delivery status is private.
    return context.json({
      challengeId, expiresAt: iso(now + policy.otpTtlMs), resendAvailableAt: iso(now + policy.resendCooldownMs),
      ...(otpUsesLocalLog(context.env, new URL(context.req.url)) ? { delivery: "local_log" as const } : {}),
    }, 202);
  }

  const invalidOtp = (context: Context<Env>) => apiError(context, "OTP_INVALID", "인증 코드가 유효하지 않습니다.");
  const invalidCredentials = (context: Context<Env>) =>
    apiError(context, "INVALID_CREDENTIALS", "이메일 또는 비밀번호를 확인해 주세요.");

  async function checkOtp(context: Context<Env>, challengeId: string, code: string) {
    const db = context.env.DB;
    const now = deps.now();
    const challenge = await db.prepare("SELECT code_hash, attempts, expires_at, consumed_at FROM auth_challenges WHERE id = ?")
      .bind(challengeId).first<{ code_hash: string; attempts: number; expires_at: number; consumed_at: number | null }>();
    if (!challenge || challenge.consumed_at !== null) return invalidOtp(context);
    if (now >= challenge.expires_at) return apiError(context, "OTP_EXPIRED", "인증 코드가 만료되었습니다.");
    if (challenge.attempts >= policy.maxVerifyAttempts) return apiError(context, "RATE_LIMITED", "새 인증 코드를 요청하세요.");
    const counted = await db.prepare("UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL AND attempts < ? RETURNING attempts")
      .bind(challengeId, policy.maxVerifyAttempts).first();
    if (!counted || await sha256(`${challengeId}:${code}`) !== challenge.code_hash) return invalidOtp(context);
  }

  const usableChallenge = "id = ? AND consumed_at IS NULL AND expires_at > ? AND (professor_id IS NOT NULL OR permits_signup = 1)";

  routes.post("/otp/verify", async context => {
    const input = await parseBody(context, otpVerifySchema);
    if (input.error) return input.error;
    const { challengeId, code } = input.data;
    const error = await checkOtp(context, challengeId, code);
    if (error) return error;
    const db = context.env.DB;
    const now = deps.now();
    // Single use: only one concurrent verifier can flip consumed_at.
    const consumed = await db.prepare(`UPDATE auth_challenges SET consumed_at = ?
      WHERE ${usableChallenge} RETURNING email, professor_id`)
      .bind(now, challengeId, now).first<{ email: string; professor_id: string | null }>();
    if (!consumed) return invalidOtp(context);

    return issueSession(context, consumed.email, consumed.professor_id, now);
  });

  const missingPasswordAccount = (context: Context<Env>) =>
    apiError(context, "NOT_FOUND", "가입된 이메일이 없습니다. 교수 회원가입을 진행해 주세요.");
  const passwordAlreadySet = (context: Context<Env>) =>
    apiError(context, "CONFLICT", "이미 비밀번호가 설정된 이메일입니다. 로그인하거나 비밀번호를 재설정해 주세요.");
  const expiredPasswordSetup = (context: Context<Env>) =>
    apiError(context, "PASSWORD_SETUP_EXPIRED", "비밀번호 설정 시간이 지났습니다. 이메일을 다시 인증해 주세요.");

  routes.post("/password/verify-code", async context => {
    const input = await parseBody(context, passwordOtpVerifySchema);
    if (input.error) return input.error;
    const { challengeId, code, purpose } = input.data;
    const error = await checkOtp(context, challengeId, code);
    if (error) return error;
    const setupToken = randomToken();
    const setupHash = await sha256(setupToken);
    const db = context.env.DB;
    const now = deps.now();
    const verified = await db.prepare(`UPDATE auth_challenges SET consumed_at = ?, password_setup_hash = ?,
      password_setup_purpose = ? WHERE ${usableChallenge} RETURNING email`)
      .bind(now, setupHash, purpose, challengeId, now).first<{ email: string }>();
    if (!verified) return invalidOtp(context);
    const account = await db.prepare(`SELECT pw.password_hash FROM professors p LEFT JOIN professor_passwords pw
      ON p.id = pw.professor_id WHERE p.email = ?`).bind(verified.email).first<{ password_hash: string | null }>();
    if (purpose === "reset" && !account) return missingPasswordAccount(context);
    if (purpose === "signup" && account?.password_hash) return passwordAlreadySet(context);
    return context.json({ setupToken, expiresAt: iso(now + PASSWORD_SETUP_TTL_MS) });
  });

  routes.post("/password/setup", async context => {
    const input = await parseBody(context, passwordSetupSchema);
    if (input.error) return input.error;
    const setupHash = await sha256(input.data.setupToken);
    const db = context.env.DB;
    const findProof = (now: number) => db.prepare(`SELECT password_setup_purpose FROM auth_challenges
      WHERE password_setup_hash = ? AND consumed_at > ?`).bind(setupHash, now - PASSWORD_SETUP_TTL_MS)
      .first<{ password_setup_purpose: PasswordSetupPurpose }>();
    const verified = await findProof(deps.now());
    if (!verified) return expiredPasswordSetup(context);
    const purpose = verified.password_setup_purpose;
    const passwordHash = await hashPassword(input.data.password);
    const now = deps.now();
    const verifiedEmail = "SELECT email FROM auth_challenges WHERE password_setup_hash = ? AND consumed_at > ?";
    const proof = [setupHash, now - PASSWORD_SETUP_TTL_MS] as const;
    // Account reuse, credential writes, session revocation and proof removal are atomic.
    const [, credentials] = await db.batch([
      db.prepare(`INSERT INTO professors (id, email, created_at)
        SELECT ?, email, ? FROM (${verifiedEmail}) WHERE ? = 'signup' ON CONFLICT(email) DO NOTHING`)
        .bind(`prof_${crypto.randomUUID()}`, now, ...proof, purpose),
      db.prepare(`INSERT INTO professor_passwords (professor_id, password_hash)
        SELECT id, ? FROM professors WHERE email = (${verifiedEmail})
        ON CONFLICT(professor_id) DO UPDATE SET password_hash = excluded.password_hash WHERE ? = 'reset'`)
        .bind(passwordHash, ...proof, purpose),
      db.prepare(`UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL
        AND professor_id = (SELECT p.id FROM professors p JOIN professor_passwords pw ON pw.professor_id = p.id
          WHERE p.email = (${verifiedEmail}) AND pw.password_hash = ?)`).bind(now, ...proof, passwordHash),
      db.prepare(`WITH verified AS MATERIALIZED (
        SELECT email FROM professors p JOIN professor_passwords pw ON pw.professor_id = p.id
        WHERE p.email = (${verifiedEmail}) AND pw.password_hash = ?)
        UPDATE auth_challenges SET consumed_at = COALESCE(consumed_at, ?), password_setup_hash = NULL,
        password_setup_purpose = NULL WHERE email = (SELECT email FROM verified)`).bind(...proof, passwordHash, now),
    ]);
    if (!credentials?.meta.changes) {
      if (!await findProof(now)) return expiredPasswordSetup(context);
      return purpose === "reset" ? missingPasswordAccount(context) : passwordAlreadySet(context);
    }
    return context.json({ passwordSet: true as const });
  });

  routes.post("/password/login", async context => {
    const input = await parseBody(context, passwordLoginSchema);
    if (input.error) return input.error;
    const { email, password } = input.data;
    const db = context.env.DB;
    const now = deps.now();
    const emailHash = await sha256(email);
    await db.prepare("DELETE FROM password_login_attempts WHERE expires_at <= ?").bind(now).run();
    const counted = await db.prepare(`INSERT INTO password_login_attempts (email_hash, attempts, expires_at)
      VALUES (?, 1, ?)
      ON CONFLICT(email_hash) DO UPDATE SET
        attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END,
        expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
      WHERE expires_at <= ? OR attempts < ? RETURNING expires_at`)
      .bind(emailHash, now + passwordLoginPolicy.windowMs, now, now, now, passwordLoginPolicy.maxAttempts).first();
    if (!counted) {
      const limit = await db.prepare("SELECT expires_at FROM password_login_attempts WHERE email_hash = ?")
        .bind(emailHash).first<{ expires_at: number }>();
      return apiError(context, "RATE_LIMITED", "잠시 후 다시 시도하세요.", {
        retryable: true, retryAfterSeconds: Math.max(1, Math.ceil(((limit?.expires_at ?? now) - now) / 1000)),
      });
    }
    const row = await db.prepare(`SELECT p.id, pw.password_hash FROM professors p
      JOIN professor_passwords pw ON pw.professor_id = p.id WHERE p.email = ?`).bind(email)
      .first<{ id: string; password_hash: string }>();
    const matches = await matchesPassword(password, row?.password_hash ?? null);
    if (!row || !matches) return invalidCredentials(context);
    return issueSession(context, email, row.id, deps.now(), { hash: row.password_hash, emailHash });
  });

  async function issueSession(context: Context<Env>, email: string, professorId: string | null, now: number,
    password?: { hash: string; emailHash: string }) {
    const db = context.env.DB;
    const token = randomToken();
    const tokenHash = await sha256(token);
    const expiresAt = now + policy.sessionTtlMs;
    const previous = sessionToken(context);
    const statements = [db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").bind(now)];
    if (professorId === null) {
      // A second verified challenge for the same normalized email reuses the existing account.
      statements.push(db.prepare("INSERT INTO professors (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING")
        .bind(`prof_${crypto.randomUUID()}`, email, now));
    }
    statements.push(db.prepare(`INSERT INTO auth_sessions (token_hash, professor_id, created_at, expires_at)
      SELECT ?, p.id, ?, ? FROM professors p LEFT JOIN professor_passwords pw ON pw.professor_id = p.id
      WHERE p.email = ? AND (? IS NULL OR p.id = ?) AND pw.password_hash IS ?`)
      .bind(tokenHash, now, expiresAt, email, professorId, professorId, password?.hash ?? null));
    const issued = "EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash = ?)";
    if (previous) statements.push(db.prepare(`UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ?
      AND revoked_at IS NULL AND ${issued}`).bind(now, await sha256(previous), tokenHash));
    if (password) statements.push(db.prepare(`DELETE FROM password_login_attempts WHERE email_hash = ? AND ${issued}`)
      .bind(password.emailHash, tokenHash));
    await db.batch(statements);
    const session = await sessionProfessor(db, token, now);
    if (!session) return password ? invalidCredentials(context) : invalidOtp(context);
    setCookie(context, COOKIE, token, {
      prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: new Date(expiresAt),
    });
    return context.json(session, 200);
  }

  routes.get("/me", async context => {
    const session = await sessionProfessor(context.env.DB, sessionToken(context), deps.now());
    return session ? context.json(session, 200) : apiError(context, "UNAUTHENTICATED", "로그인이 필요합니다.");
  });

  routes.post("/logout", async context => {
    const token = sessionToken(context);
    if (token) {
      await context.env.DB.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
        .bind(deps.now(), await sha256(token)).run();
    }
    deleteCookie(context, COOKIE, { prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Lax" });
    return context.json({ loggedOut: true as const }, 200);
  });

  return routes;
}
