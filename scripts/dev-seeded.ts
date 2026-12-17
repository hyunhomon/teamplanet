/**
 * Local full stack with synthetic data, for trying the professor UI by hand. Never deploys or calls a real service:
 * Slack, mail and the model are the E2E fakes (tests/e2e/provider.ts). Run `bun run build` first.
 *
 *   bun run dev:seeded            # http://127.0.0.1:8790, keeps data between runs
 *   bun run dev:seeded -- --reset # start over with fresh seed data
 *
 * Sign in with dev-professor@example.invalid; the code is printed here. All names are invented.
 */
import { globSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { Miniflare, convertV4MiniflareOptions, type V4MiniflareOptions } from "miniflare";
import type { D1Database, Queue } from "@cloudflare/workers-types";
import { flushOutbox, JobStore } from "@teamplanet/queue";
import { randomToken, sha256 } from "../apps/api/src/auth";
import { bindings, identity, syntheticProvider, type SyntheticSlackUser } from "../tests/e2e/provider";

const root = resolve(import.meta.dir, ".."), dir = join(root, "node_modules/.cache/dev-seeded");
const port = Number(process.env.PORT ?? 8790), email = "dev-professor@example.invalid", consentVersion = "dev-form-v1";
if (!process.env.TEAMPLANET_DEV_NODE) {
  if (process.argv.includes("--reset")) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const workers = await Bun.build({ entrypoints: [join(root, "tests/e2e/api-worker.ts"), join(root, "tests/e2e/consumer-worker.ts")], root, outdir: dir, target: "node", format: "esm" });
  if (!workers.success) throw Error(`worker build: ${workers.logs}`);
  const runner = await Bun.build({ entrypoints: [import.meta.path], target: "node", format: "esm", external: ["miniflare", "drizzle-orm/migrator", "zod"], outdir: join(dir, "runner"), define: { "import.meta.dir": JSON.stringify(import.meta.dir) } });
  if (!runner.success) throw Error(`runner build: ${runner.logs}`);
  const child = Bun.spawn(["node", runner.outputs[0]!.path], { stdin: "ignore", stdout: "inherit", stderr: "inherit", env: { ...process.env, TEAMPLANET_DEV_NODE: "1" } });
  process.exit(await child.exited);
}

// Slack people: most match a student name exactly; one only has a nickname and two share a name, to show manual linking.
const users: SyntheticSlackUser[] = [
  { id: identity.user, realName: "김하늘" }, { id: "USYNTHDEV02", realName: "이도윤" }, { id: "USYNTHDEV03", realName: "박서연" },
  { id: "USYNTHDEV04", realName: "최지호" }, { id: "USYNTHDEV05", realName: "정민준" }, { id: "USYNTHDEV06", realName: "강예린" },
  { id: "USYNTHDEV07", realName: "", displayName: "seojun.y" }, { id: "USYNTHDEV08", realName: "이지우" }, { id: "USYNTHDEV09", realName: "이지우", displayName: "jiwoo2" },
  { id: "USYNTHDEV10", realName: "한유나" }, { id: "USYNTHDEV11", realName: "오세훈" },
];
const provider = syntheticProvider(users);
provider.state.enabled = true; // the one synthetic channel message is visible, so an analysis can run
const clock = setInterval(() => { provider.state.now = Date.now(); }, 250);
provider.state.now = Date.now();
provider.state.channels = Date.now() % 1e9; // fake channel IDs must stay unique across restarts of the saved DB
const send = async (request: Request) => {
  const response = await provider.send(request);
  if (new URL(request.url).hostname === "api.resend.com") console.log(`\n  인증 코드: ${provider.state.code}\n`);
  return response;
};

const deployConfigPath = join(root, "apps/web/.wrangler/deploy/config.json");
const { configPath } = JSON.parse(readFileSync(deployConfigPath, "utf8")) as { configPath: string };
const workerConfigPath = resolve(dirname(deployConfigPath), configPath), webRoot = dirname(workerConfigPath);
const webConfig = JSON.parse(readFileSync(workerConfigPath, "utf8")) as { main: string; compatibility_date: string; compatibility_flags: string[];
  assets: { directory: string; binding?: string; run_worker_first?: boolean | string[] } };
const webMain = resolve(webRoot, webConfig.main);
const webChunks = globSync("**/*.{js,mjs}", { cwd: webRoot }).map(path => resolve(webRoot, path)).filter(path => path !== webMain);
const common = { compatibilityDate: "2026-10-24", compatibilityFlags: ["nodejs_compat"], outboundService: send };
const d1Databases = { DB: "dev-seeded" }, r2Buckets = { CONSENT_DOCS: "dev-consent-documents" }, queue = "dev-jobs", dlq = "dev-dlq";
const mf = new Miniflare(convertV4MiniflareOptions({ host: "127.0.0.1", port, resourcePersistencePath: join(dir, "state"), workers: [
  { name: "dev-web", modulesRoot: webRoot, modules: [webMain, ...webChunks].map(path => ({ type: "ESModule" as const, path })),
    compatibilityDate: webConfig.compatibility_date, compatibilityFlags: webConfig.compatibility_flags, outboundService: send, serviceBindings: { API: "dev-api" },
    assets: { directory: resolve(webRoot, webConfig.assets.directory), binding: webConfig.assets.binding, run_worker_first: webConfig.assets.run_worker_first, routerConfig: { has_user_worker: true } } },
  { name: "dev-api", modules: true, scriptPath: join(dir, "tests/e2e/api-worker.js"), ...common, bindings: { ...bindings, AUTH_SEEDED_OTP_LOG: "true" }, d1Databases, r2Buckets, queueProducers: { WORK_QUEUE: queue } },
  { name: "dev-consumer", modules: true, scriptPath: join(dir, "tests/e2e/consumer-worker.js"), ...common, bindings, d1Databases, r2Buckets,
    queueProducers: { WORK_QUEUE: queue, DEAD_LETTER_QUEUE: dlq }, queueConsumers: { [queue]: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 4, retryDelay: 1, deadLetterQueue: dlq } } },
] } as unknown as V4MiniflareOptions));

const base = new URL(String(await mf.ready)).origin;
const db = await mf.getD1Database("DB", "dev-api") as unknown as D1Database;
const migrated = await db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'professors'").first();
// A saved DB keeps its data, so migrations added later are applied on start; dev_migrations records which ran.
const migrations = readMigrationFiles({ migrationsFolder: join(root, "packages/db/migrations") });
await db.prepare("CREATE TABLE IF NOT EXISTS dev_migrations (hash TEXT PRIMARY KEY)").run();
if (migrated && !await db.prepare("SELECT 1 FROM dev_migrations").first()) {
  // ponytail: a DB saved before this table existed has everything through 0018, and 0019 once team_members
  // no longer references student_slack_mappings. Drop this branch once no such local DB is left (or run --reset).
  const before0019 = (await db.prepare("SELECT sql FROM sqlite_master WHERE name = 'team_members'").first<{ sql: string }>())?.sql.includes("student_slack_mappings");
  const passwordTables = await db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'professor_passwords'").first();
  const setupProof = await db.prepare("SELECT 1 FROM pragma_table_info('auth_challenges') WHERE name = 'password_setup_hash'").first();
  const applied = before0019 ? 19 : !passwordTables ? 25 : !setupProof ? 26 : migrations.length;
  for (const migration of migrations.slice(0, applied)) {
    await db.prepare("INSERT INTO dev_migrations VALUES (?)").bind(migration.hash).run();
  }
}
for (const migration of migrations) {
  if (await db.prepare("SELECT 1 FROM dev_migrations WHERE hash = ?").bind(migration.hash).first()) continue;
  await db.batch([...migration.sql.map(sql => db.prepare(sql.trim())), db.prepare("INSERT INTO dev_migrations VALUES (?)").bind(migration.hash)]);
  if (migrated) console.log(`새 DB 변경을 적용했습니다 (${migration.folderMillis}).`);
}
if (!migrated) await db.prepare("CREATE TABLE IF NOT EXISTS e2e_deliveries (id TEXT PRIMARY KEY)").run();
// The operator approves a paper consent form version; the professor then picks it for a course.
// "test" is approved too (also in a saved DB), so a course can be set up locally by typing test as the form version.
for (const version of [consentVersion, "test"]) await db.prepare("INSERT INTO consent_policies VALUES (?, 0, 'synthetic-operator') ON CONFLICT DO NOTHING").bind(version).run();
const producer = await mf.getQueueProducer("WORK_QUEUE", "dev-api"), dead = await mf.getQueueProducer("DEAD_LETTER_QUEUE", "dev-consumer");
let flushing = false;
const outbox = setInterval(() => {
  if (flushing) return;
  flushing = true;
  void flushOutbox(new JobStore(db, () => provider.state.now), producer as unknown as Queue<any>, dead as unknown as Queue<any>)
    .catch(error => console.error("outbox", String(error))).finally(() => { flushing = false; });
}, 250);

let cookie = "";
async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${base}/v1/${path}`, { method, redirect: "manual",
    headers: { Origin: base, Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const setCookie = response.headers.getSetCookie().find(value => value.startsWith("__Host-teamplanet_session="));
  if (setCookie) cookie = setCookie.split(";")[0]!;
  if (response.status >= 400) throw Error(`${method} ${path} → ${response.status} ${await response.text()}`);
  return (response.status === 302 ? response.headers.get("Location") : await response.json().catch(() => null)) as T;
}

async function seed() {
  const { challengeId } = await api("auth/otp/request", "POST", { email });
  await api("auth/otp/verify", "POST", { challengeId, code: provider.state.code });
  const authorize = new URL(await api<string>("slack/install"));
  await api(`slack/oauth/callback?code=synthetic-code&state=${authorize.searchParams.get("state")}`);
  const { workspace } = await api("slack/connection");
  const day = 86_400_000, now = Date.now();

  const capstone = await api("courses", "POST", { name: "캡스톤디자인 (합성)" });
  await api(`courses/${capstone.id}/pilot`, "PUT", { consentVersion, startsAt: new Date(now - 30 * day).toISOString(), endsAt: new Date(now + 60 * day).toISOString() });
  await api(`courses/${capstone.id}/rubric`, "PUT", { rubricVersion: "communication-v1", selectedCompetencies: ["clarity", "information_sharing", "decision_execution"] });
  await api(`courses/${capstone.id}/inquiry-settings`, "PUT", { days: 7 });
  // A second course left unset, to show the setup checklist.
  await api("courses", "POST", { name: "소프트웨어공학 (합성)" });

  const teams = [];
  for (const name of ["1팀", "2팀", "3팀"]) teams.push(await api("teams", "POST", { courseId: capstone.id, workspaceId: workspace.id, name }));
  const students: Record<string, any> = {};
  for (const name of ["김하늘", "이도윤", "박서연", "최지호", "정민준", "강예린", "윤서준", "이지우"]) {
    students[name] = await api(`courses/${capstone.id}/students`, "POST", { displayName: name });
  }
  const slackId = (name: string) => users.find(user => user.realName === name)!.id;
  const plan: [number, string[]][] = [[0, ["김하늘", "이도윤", "박서연"]], [1, ["최지호", "정민준"]], [2, ["강예린"]]];
  for (const [index, names] of plan) {
    for (const name of names) await api(`teams/${teams[index].id}/members/${students[name].id}`, "PUT", { workspaceId: workspace.id, slackUserId: slackId(name) });
    provider.state.channelMembers[teams[index].channelId] = names.map(slackId);
  }

  // 1팀: paper consent, collection on, and two student inquiries through each student's personal link (#94).
  const tokens: string[] = [];
  for (const [i, name] of ["김하늘", "이도윤", "박서연"].entries()) {
    await api(`teams/${teams[0].id}/consents/${students[name].id}`, "PUT", { status: "granted", version: consentVersion, evidenceRef: `동의서 ${i + 1}번` });
    const token = randomToken();
    await db.prepare("UPDATE students SET access_hash = ? WHERE id = ?").bind(await sha256(token), students[name].id).run();
    tokens.push(token);
  }
  await api(`teams/${teams[0].id}/activate`, "POST", {});
  // 2팀: one paper consent recorded.
  await api(`teams/${teams[1].id}/consents/${students["최지호"].id}`, "PUT", { status: "granted", version: consentVersion, evidenceRef: "동의서 4번" });

  const asked = ["피드백은 언제 확인할 수 있나요?", "제 발언 중 분석에서 빼고 싶은 메시지가 있어요. 어떻게 요청하나요?"];
  for (const [i, body] of asked.entries()) {
    const { ticket } = await api("student-inquiries/lookup", "POST", { token: tokens[i] });
    const inquiry = await api("student-inquiries", "POST", { token: tokens[i], ticket, body });
    if (i === 0) await api(`inquiries/${inquiry.id}/answer`, "PUT", { answer: "학기 중간 점검 뒤 교수 검토를 거쳐 공유합니다." });
  }
}

try {
  if (await db.prepare("SELECT 1 FROM professors WHERE email = ?").bind(email).first()) console.log("기존 합성 데이터를 사용합니다. 새로 시작하려면 --reset");
  else { await seed(); console.log("합성 데이터를 넣었습니다: 수업 2개, 팀 3개, 학생 8명, 문의 2건 (1팀은 수집 중)"); }
  console.log(`\n  ${base}/login 에서 ${email} 로 로그인하세요. 처음에는 '비밀번호 재설정'을 선택하세요. 인증 코드는 이 창에 표시됩니다.`);
  console.log("  Slack·메일·모델은 모두 가짜입니다. '연결 관리'는 실제 Slack으로 이동하므로 누르지 마세요. 종료: Ctrl+C\n");
} catch (error) {
  console.error("seed failed:", error);
  clearInterval(clock); clearInterval(outbox); await mf.dispose(); process.exit(1);
}
process.on("SIGINT", async () => { clearInterval(clock); clearInterval(outbox); await mf.dispose(); process.exit(0); });
