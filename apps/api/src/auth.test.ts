import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  apiErrorSchema, logoutResponseSchema, otpRequestResponseSchema, passwordOtpVerifyResponseSchema, sessionResponseSchema,
} from "@teamplanet/contracts";
import { professors } from "@teamplanet/contracts/fixtures";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { authPolicy, passwordLoginPolicy, sha256 } from "./auth";
import { createApp, type Bindings } from "./index";
import { defaultMailer, resendMailer, type OtpMail } from "./mailer";

const ORIGIN = "https://teamplanet.cloby.co";
const professor = professors[0]!;
const password = "synthetic setup passphrase";
let clock: number;
let database: ReturnType<typeof sqliteD1>;
let sent: OtpMail[];
let mailFails: boolean;
let app: ReturnType<typeof createApp>;
let env: Bindings;

beforeEach(() => {
  clock = Date.parse("2026-10-27T00:00:00.000Z");
  database = sqliteD1();
  database.sqlite.run("INSERT INTO professors (id, email, created_at) VALUES (?, ?, ?)", [professor.id, professor.email, Date.parse(professor.createdAt)]);
  sent = [];
  mailFails = false;
  app = createApp({
    now: () => clock, sleep: async () => {}, policy: authPolicy,
    mailer: () => async mail => { if (mailFails) throw new Error("EMAIL_PROVIDER_STATUS_500"); sent.push(mail); },
  });
  env = { DB: database.db } as Bindings;
});
afterEach(() => database.sqlite.close());

function call(path: string, init: { method?: string; body?: unknown; cookie?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.origin !== null) headers.Origin = init.origin ?? ORIGIN;
  if (init.cookie) headers.Cookie = init.cookie;
  return app.request(`${ORIGIN}/v1/auth${path}`, {
    method: init.method ?? "POST", headers,
    body: typeof init.body === "string" ? init.body : init.body === undefined ? undefined : JSON.stringify(init.body),
  }, env);
}
const requestOtp = (email = professor.email) => call("/otp/request", { body: { email } });
async function errorCode(response: Response) { return apiErrorSchema.parse(await response.json()).error.code; }
async function login() {
  const accepted = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  const response = await call("/otp/verify", { body: { challengeId: accepted.challengeId, code: sent.at(-1)!.code } });
  const cookie = response.headers.get("Set-Cookie")!.split(";")[0]!;
  return { response, cookie };
}

test("signup consumes verified email proof once and requires separate password sign-in", async () => {
  const email = "new-password-professor@example.invalid";
  const { challengeId } = otpRequestResponseSchema.parse(await (await requestOtp(email)).json());
  const code = sent.at(-1)!.code;
  const account = () => database.sqlite.query("SELECT id FROM professors WHERE email = ?").get(email);
  const verify = (submitted: string) => call("/password/verify-code", { body: { challengeId, code: submitted, purpose: "signup" } });
  expect(await errorCode(await verify(code === "000000" ? "000001" : "000000"))).toBe("OTP_INVALID");
  expect(account()).toBeNull();
  const verifications = await Promise.all([verify(code), verify(code)]);
  expect(verifications.map(response => response.status).sort()).toEqual([200, 401]);
  const proofResponse = verifications.find(response => response.ok)!;
  expect(proofResponse.headers.get("Set-Cookie")).toBeNull();
  const { setupToken } = passwordOtpVerifyResponseSchema.parse(await proofResponse.json());
  expect(account()).toBeNull();
  const setup = () => call("/password/setup", { body: { setupToken, password } });
  const responses = await Promise.all([setup(), setup()]);
  expect(responses.map(response => response.status).sort()).toEqual([200, 401]);
  expect(responses.every(response => response.headers.get("Set-Cookie") === null)).toBe(true);
  expect(database.sqlite.query("SELECT password_hash FROM professor_passwords").get()).toEqual({
    password_hash: expect.stringMatching(/^scrypt-v1\$[0-9a-f]{32}\$[0-9a-f]{64}$/),
  });
  const response = await call("/password/login", { body: { email: email.toUpperCase(), password } });
  expect(response.status).toBe(200);
  expect(response.headers.get("Set-Cookie")).toContain("__Host-teamplanet_session=");
  const registered = sessionResponseSchema.parse(await response.json()).professor;
  expect(registered.email).toBe(email);
  expect(account()).toEqual({ id: registered.id });
  const cookie = response.headers.get("Set-Cookie")!.split(";")[0]!;
  clock += authPolicy.resendCooldownMs;
  const next = otpRequestResponseSchema.parse(await (await requestOtp(email)).json());
  const duplicate = await call("/password/verify-code", {
    body: { challengeId: next.challengeId, code: sent.at(-1)!.code, purpose: "signup" },
  });
  expect(await errorCode(duplicate)).toBe("CONFLICT");
  expect(await errorCode(await call("/otp/verify", { body: { challengeId: next.challengeId, code: sent.at(-1)!.code } }))).toBe("OTP_INVALID");
  expect((await call("/me", { method: "GET", cookie })).status).toBe(200);
});

test("email-verified password reset preserves the professor and revokes earlier sessions", async () => {
  const { cookie } = await login();
  clock += authPolicy.resendCooldownMs;
  const { challengeId } = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  const verified = await call("/password/verify-code", { body: { challengeId, code: sent.at(-1)!.code, purpose: "reset" } });
  const { setupToken } = passwordOtpVerifyResponseSchema.parse(await verified.json());
  const reset = await call("/password/setup", { body: { setupToken, password } });
  expect(await reset.json()).toEqual({ passwordSet: true });
  expect(await errorCode(await call("/me", { method: "GET", cookie }))).toBe("UNAUTHENTICATED");
  const signIn = await call("/password/login", { body: { email: professor.email, password } });
  expect(sessionResponseSchema.parse(await signIn.json()).professor).toEqual(professor);

  const email = "missing-professor@example.invalid";
  const fresh = otpRequestResponseSchema.parse(await (await requestOtp(email)).json());
  const missing = await call("/password/verify-code", { body: { challengeId: fresh.challengeId, code: sent.at(-1)!.code, purpose: "reset" } });
  expect(missing.status).toBe(404);
  expect(database.sqlite.query("SELECT id FROM professors WHERE email = ?").get(email)).toBeNull();
});

test("expired or unrelated password setup proof cannot create a professor", async () => {
  const email = "expired-setup@example.invalid";
  const { challengeId } = otpRequestResponseSchema.parse(await (await requestOtp(email)).json());
  const verified = await call("/password/verify-code", { body: { challengeId, code: sent.at(-1)!.code, purpose: "signup" } });
  const proof = passwordOtpVerifyResponseSchema.parse(await verified.json());
  expect(await errorCode(await call("/password/setup", { body: { setupToken: "a".repeat(43), password } }))).toBe("PASSWORD_SETUP_EXPIRED");
  clock = Date.parse(proof.expiresAt);
  expect(await errorCode(await call("/password/setup", { body: { setupToken: proof.setupToken, password } }))).toBe("PASSWORD_SETUP_EXPIRED");
  expect(database.sqlite.query("SELECT id FROM professors WHERE email = ?").get(email)).toBeNull();
});

test("password login is generic for missing credentials and rate limits guesses with a retry deadline", async () => {
  const signIn = (email: string) => call("/password/login", { body: { email, password } });
  expect(await errorCode(await signIn("unknown@example.invalid"))).toBe("INVALID_CREDENTIALS");
  for (let attempt = 0; attempt < passwordLoginPolicy.maxAttempts; attempt++) {
    expect(await errorCode(await signIn(professor.email))).toBe("INVALID_CREDENTIALS");
  }
  const limited = await signIn(professor.email.toUpperCase());
  expect(limited.headers.get("Retry-After")).toBe(String(passwordLoginPolicy.windowMs / 1000));
  expect(await errorCode(limited)).toBe("RATE_LIMITED");
  clock += passwordLoginPolicy.windowMs;
  expect(await errorCode(await signIn(professor.email))).toBe("INVALID_CREDENTIALS");
});

test("OTP login issues a hardened session cookie that /me and logout honour", async () => {
  const { response, cookie } = await login();
  expect(response.status).toBe(200);
  expect(sessionResponseSchema.parse(await response.json())).toEqual({
    professor, expiresAt: new Date(clock + authPolicy.sessionTtlMs).toISOString(),
  });
  const setCookie = response.headers.get("Set-Cookie")!;
  expect(setCookie).toStartWith("__Host-teamplanet_session=");
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(setCookie).toContain(flag);
  expect(setCookie).not.toContain("Domain");
  expect(response.headers.get("Cache-Control")).toBe("no-store");

  const me = await call("/me", { method: "GET", cookie });
  expect(sessionResponseSchema.parse(await me.json()).professor).toEqual(professor);

  const logout = await call("/logout", { cookie });
  expect(logoutResponseSchema.parse(await logout.json())).toEqual({ loggedOut: true });
  expect(logout.headers.get("Set-Cookie")).toContain("Max-Age=0");
  expect(await errorCode(await call("/me", { method: "GET", cookie }))).toBe("UNAUTHENTICATED");
  expect((await call("/logout", { cookie })).status).toBe(200);
  expect((await call("/logout")).status).toBe(200);
});

test("only hashes of OTP codes and session tokens are stored", async () => {
  const { cookie } = await login();
  const stored = JSON.stringify(database.sqlite.query("SELECT * FROM auth_challenges, auth_sessions").all());
  expect(stored).not.toContain(sent[0]!.code);
  expect(stored).not.toContain(cookie.split("=")[1]!);
});

test("new emails receive a code and create one normalized account only on successful verification", async () => {
  const registered = await requestOtp("PROFESSOR-A@example.invalid");
  const email = "new-professor@example.invalid";
  const stranger = await requestOtp("New-Professor@example.invalid");
  expect(registered.status).toBe(202);
  expect(stranger.status).toBe(202);
  otpRequestResponseSchema.parse(await registered.json());
  const { challengeId } = otpRequestResponseSchema.parse(await stranger.json());
  expect(sent.map(mail => mail.to)).toEqual([professor.email, email]);
  const account = () => database.sqlite.query("SELECT id FROM professors WHERE email = ?").get(email);
  expect(account()).toBeNull();
  const code = sent[1]!.code;
  const wrong = code === "000000" ? "000001" : "000000";
  expect(await errorCode(await call("/otp/verify", { body: { challengeId, code: wrong } }))).toBe("OTP_INVALID");
  expect(account()).toBeNull();
  expect(await errorCode(await requestOtp(email))).toBe("RATE_LIMITED");

  // Two live challenges for the same new email still create exactly one account.
  clock += authPolicy.resendCooldownMs;
  const second = otpRequestResponseSchema.parse(await (await requestOtp(email)).json());
  const results = await Promise.all([
    call("/otp/verify", { body: { challengeId, code } }),
    call("/otp/verify", { body: { challengeId: second.challengeId, code: sent[2]!.code } }),
  ]);
  expect(results.map(result => result.status)).toEqual([200, 200]);
  const accounts = await Promise.all(results.map(async result => sessionResponseSchema.parse(await result.json()).professor));
  expect(accounts[0]).toEqual(accounts[1]);
  expect(accounts[0]).toMatchObject({ email });
  expect(account()).toEqual({ id: accounts[0]!.id });
  expect(await errorCode(await call("/otp/verify", { body: { challengeId, code } }))).toBe("OTP_INVALID");

  clock += authPolicy.resendCooldownMs;
  const next = otpRequestResponseSchema.parse(await (await requestOtp(email)).json());
  const loginAgain = await call("/otp/verify", { body: { challengeId: next.challengeId, code: sent.at(-1)!.code } });
  expect(sessionResponseSchema.parse(await loginAgain.json()).professor).toEqual(accounts[0]);
});

test("an unlinked challenge created before signup was enabled stays invalid", async () => {
  const challengeId = `challenge_${crypto.randomUUID()}`;
  const code = "123456";
  database.sqlite.run(`INSERT INTO auth_challenges (id, email, code_hash, created_at, expires_at)
    VALUES (?, 'unlinked@example.invalid', ?, ?, ?)`, [challengeId, await sha256(`${challengeId}:${code}`), clock, clock + authPolicy.otpTtlMs]);
  expect(await errorCode(await call("/otp/verify", { body: { challengeId, code } }))).toBe("OTP_INVALID");
  expect(database.sqlite.query("SELECT id FROM professors WHERE email = 'unlinked@example.invalid'").get()).toBeNull();
});

test("expired, reused and wrong codes fail; attempts are capped per challenge", async () => {
  const first = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  const code = sent[0]!.code;
  const wrong = code === "000000" ? "000001" : "000000";
  for (let attempt = 0; attempt < authPolicy.maxVerifyAttempts; attempt++) {
    expect(await errorCode(await call("/otp/verify", { body: { challengeId: first.challengeId, code: wrong } }))).toBe("OTP_INVALID");
  }
  expect(await errorCode(await call("/otp/verify", { body: { challengeId: first.challengeId, code } }))).toBe("RATE_LIMITED");

  clock += authPolicy.resendCooldownMs;
  const second = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  expect((await call("/otp/verify", { body: { challengeId: second.challengeId, code: sent[1]!.code } })).status).toBe(200);
  expect(await errorCode(await call("/otp/verify", { body: { challengeId: second.challengeId, code: sent[1]!.code } }))).toBe("OTP_INVALID");

  clock += authPolicy.resendCooldownMs;
  const third = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  clock += authPolicy.otpTtlMs;
  expect(await errorCode(await call("/otp/verify", { body: { challengeId: third.challengeId, code: sent[2]!.code } }))).toBe("OTP_EXPIRED");
});

test("concurrent verification of one code yields exactly one session", async () => {
  const { challengeId } = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  const body = { challengeId, code: sent[0]!.code };
  const results = await Promise.all([call("/otp/verify", { body }), call("/otp/verify", { body }), call("/otp/verify", { body })]);
  expect(results.map(response => response.status).sort()).toEqual([200, 401, 401]);
  expect(database.sqlite.query("SELECT COUNT(*) AS count FROM auth_sessions").get()).toEqual({ count: 1 });
});

test("resend cooldown and hourly limit return 429 with Retry-After", async () => {
  expect((await requestOtp()).status).toBe(202);
  const tooSoon = await requestOtp();
  expect(tooSoon.status).toBe(429);
  expect(tooSoon.headers.get("Retry-After")).toBe("60");
  expect(apiErrorSchema.parse(await tooSoon.json()).error).toMatchObject({ retryable: true, retryAfterSeconds: 60 });
  for (let request = 1; request < authPolicy.maxRequestsPerHour; request++) {
    clock += authPolicy.resendCooldownMs;
    expect((await requestOtp()).status).toBe(202);
  }
  clock += authPolicy.resendCooldownMs;
  const hourly = await requestOtp();
  expect(hourly.status).toBe(429);
  expect(Number(hourly.headers.get("Retry-After"))).toBe(60 * 60 - authPolicy.maxRequestsPerHour * 60);
});

test("delivery failure preserves opaque responses, unusable challenges and identical throttles", async () => {
  const logs: string[] = [];
  const spy = spyOn(console, "error").mockImplementation((...args) => { logs.push(args.join(" ")); });
  mailFails = true;
  const registered = await requestOtp();
  const unknown = await requestOtp("unknown@example.invalid");
  expect(registered.status).toBe(202);
  expect(unknown.status).toBe(202);
  const a = otpRequestResponseSchema.parse(await registered.json());
  const b = otpRequestResponseSchema.parse(await unknown.json());
  for (const challengeId of [a.challengeId, b.challengeId]) {
    for (let i = 0; i < authPolicy.maxVerifyAttempts; i++) {
      expect(await errorCode(await call("/otp/verify", { body: { challengeId, code: "000000" } }))).toBe("OTP_INVALID");
    }
    expect(await errorCode(await call("/otp/verify", { body: { challengeId, code: "000000" } }))).toBe("RATE_LIMITED");
  }
  expect((await requestOtp()).status).toBe(429);
  expect((await requestOtp("unknown@example.invalid")).status).toBe(429);
  for (let i=1; i<authPolicy.maxRequestsPerHour; i++) {
    clock += authPolicy.resendCooldownMs;
    expect((await requestOtp()).status).toBe(202);
    expect((await requestOtp("unknown@example.invalid")).status).toBe(202);
  }
  clock += authPolicy.resendCooldownMs;
  expect((await requestOtp()).status).toBe(429);
  expect((await requestOtp("unknown@example.invalid")).status).toBe(429);
  expect(database.sqlite.query("SELECT COUNT(*) AS count FROM auth_challenges WHERE professor_id IS NOT NULL OR permits_signup = 1").get()).toEqual({count:0});
  expect(database.sqlite.query("SELECT COUNT(*) AS count FROM auth_sessions").get()).toEqual({count:0});
  spy.mockRestore();
  expect(logs).toEqual(Array(2 * authPolicy.maxRequestsPerHour).fill("auth.email_delivery_failed EMAIL_PROVIDER_STATUS_500"));
});

test("mail configuration errors are identical for registered and unknown emails", async () => {
 app=createApp({now:()=>clock,sleep:async()=>{},policy:authPolicy,mailer:defaultMailer});
 for(const email of [professor.email,"unknown@example.invalid"]){
  const response=await requestOtp(email);
  expect(response.status).toBe(503);
  expect(await errorCode(response)).toBe("EMAIL_DELIVERY_UNAVAILABLE");
 }
 expect(database.sqlite.query("SELECT count(*) AS count FROM auth_challenges").get()).toEqual({count:0});
});

test("slow or failed background mail cannot change request latency or expose provider details", async () => {
 const rejectDelivery: ((error: Error) => void)[] = [];
 const tasks:Promise<void>[]=[];
 app=createApp({now:()=>clock,sleep:async()=>{},policy:authPolicy,defer:task=>{tasks.push(task);},
  mailer:()=>()=>new Promise<void>((_resolve,reject)=>{rejectDelivery.push(reject);})});
 const spy=spyOn(console,"error").mockImplementation(()=>{});
 const registered=await requestOtp();
 expect(registered.status).toBe(202);
 const unknown=await requestOtp("unknown@example.invalid");
 expect(unknown.status).toBe(202);
 expect(tasks).toHaveLength(2);
 for (const reject of rejectDelivery) reject(new Error("secret-code-and-provider-body"));
 await Promise.all(tasks);
 expect(spy).toHaveBeenCalledWith("auth.email_delivery_failed","EMAIL_PROVIDER_UNAVAILABLE");
 spy.mockRestore();
});

test("state-changing requests from another or missing origin are rejected before any write", async () => {
  for (const origin of ["https://evil.example", null]) {
    const response = await call("/otp/request", { body: { email: professor.email }, origin });
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe("FORBIDDEN");
  }
  expect(sent).toEqual([]);
  expect(database.sqlite.query("SELECT COUNT(*) AS count FROM auth_challenges").get()).toEqual({ count: 0 });
});

test("sessions expire, and a new login revokes the session cookie it replaces", async () => {
  const first = await login();
  clock += authPolicy.resendCooldownMs;
  const accepted = otpRequestResponseSchema.parse(await (await requestOtp()).json());
  const second = await call("/otp/verify", { body: { challengeId: accepted.challengeId, code: sent[1]!.code }, cookie: first.cookie });
  const secondCookie = second.headers.get("Set-Cookie")!.split(";")[0]!;
  expect(await errorCode(await call("/me", { method: "GET", cookie: first.cookie }))).toBe("UNAUTHENTICATED");
  expect((await call("/me", { method: "GET", cookie: secondCookie })).status).toBe(200);
  clock += authPolicy.sessionTtlMs;
  expect(await errorCode(await call("/me", { method: "GET", cookie: secondCookie }))).toBe("UNAUTHENTICATED");
});

test("malformed or invalid input is a 400 validation error without echoing the input", async () => {
  for (const [path, body] of [["/otp/request", "{not json"], ["/otp/request", { email: "not-an-email" }], ["/otp/verify", { challengeId: "x", code: "12" }]] as const) {
    const response = await call(path, { body });
    expect(response.status).toBe(400);
    const error = apiErrorSchema.parse(await response.json()).error;
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(JSON.stringify(error)).not.toContain("not-an-email");
  }
});

test("console OTP delivery needs the explicit dev flag and a loopback host", async () => {
  const flag = { AUTH_DEV_LOG_OTP: "true" };
  const mail = { to: professor.email, code: "012345", challengeId: "challenge_x", expiresAt: new Date() };
  expect(defaultMailer(flag, new URL(`${ORIGIN}/v1`))).toBeNull();
  expect(defaultMailer({}, new URL("http://127.0.0.1:4321/v1"))).toBeNull();
  const log = spyOn(console, "log").mockImplementation(() => {});
  await defaultMailer(flag, new URL("http://127.0.0.1:4321/v1"))!(mail);
  expect(log).toHaveBeenCalledTimes(1);
  log.mockRestore();
});

test("Resend adapter sends one idempotent request and surfaces provider errors", async () => {
  const requests: Request[] = [];
  const send = (status: number) => (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    return new Response("{}", { status });
  }) as typeof fetch;
  const mail = { to: professor.email, code: "012345", challengeId: "challenge_x", expiresAt: new Date() };
  await resendMailer("re_test", "TeamPlanet <login@example.invalid>", send(200))(mail);
  expect(requests[0]!.headers.get("Idempotency-Key")).toBe("challenge_x");
  expect(await requests[0]!.json()).toMatchObject({ to: [professor.email], from: "TeamPlanet <login@example.invalid>" });
  await expect(resendMailer("re_test", "x@example.invalid", send(422))(mail)).rejects.toThrow("EMAIL_PROVIDER_STATUS_422");
});
