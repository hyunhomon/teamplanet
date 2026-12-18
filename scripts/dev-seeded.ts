/**
 * Local full stack with synthetic data, for trying the professor UI by hand. Never deploys or calls a real service:
 * Slack, mail and the model are the E2E fakes (tests/e2e/provider.ts). Run `bun run build` first.
 *
 *   bun run dev:seeded            # http://127.0.0.1:8790, keeps data between runs
 *   bun run dev:seeded -- --reset # start over with fresh seed data
 *   bun run dev:demo -- --email=you@example.com [--reset]  # 시연용: 수업 8개를 따로 저장된 DB에 (http://127.0.0.1:8795)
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

// --demo keeps its own saved DB and port, so it never touches the dev:seeded data; flags reach the node child through env.
if (!process.env.TEAMPLANET_DEV_NODE) {
  process.env.TEAMPLANET_DEMO = process.argv.includes("--demo") ? "1" : "";
  process.env.TEAMPLANET_DEMO_EMAIL = process.argv.find(arg => arg.startsWith("--email="))?.slice("--email=".length) ?? "";
}
const demoMode = process.env.TEAMPLANET_DEMO === "1";
const root = resolve(import.meta.dir, ".."), dir = join(root, demoMode ? "node_modules/.cache/dev-demo" : "node_modules/.cache/dev-seeded");
const port = Number(process.env.PORT ?? (demoMode ? 8795 : 8790)), consentVersion = "dev-form-v1";
const email = process.env.TEAMPLANET_DEMO_EMAIL || "dev-professor@example.invalid";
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
// Demo: 7 courses x 3 teams x 3 students, each an invented name with its own Slack account.
const demoNames = ["김", "이", "박", "최", "정", "강", "조", "윤", "장"].flatMap(last => ["민서", "지후", "서윤", "도현", "하은", "준우", "수아"].map(first => last + first)).slice(0, 60);
if (demoMode) users.push(...demoNames.map((realName, i) => ({ id: `USYNTHDEMO${String(i + 1).padStart(3, "0")}`, realName })));
const provider = syntheticProvider(users);
provider.state.enabled = true; // the one synthetic channel message is visible, so an analysis can run
const clock = setInterval(() => { provider.state.now = Date.now(); }, 250);
provider.state.now = Date.now();
provider.state.channels = Date.now() % 1e9; // fake channel IDs must stay unique across restarts of the saved DB
// A short invented team conversation (1팀: 김하늘, 이도윤, 박서연) instead of the single E2E message, so an analysis
// run shows something worth reading. `summary` and `tags` replace the fake model's one generic sentence per message.
const demo = [
  ["김하늘", "회의 정리 공유합니다. 이번 주 목표는 로그인 화면, 분실물 등록 API, 중간발표 자료 초안이고 마감은 금요일 18시예요.", "주간 목표 세 가지와 마감 시각을 정리해 팀에 전달했다.", ["clarity", "decision_execution"]],
  ["이도윤", "등록 API는 제가 맡을게요. 사진 업로드는 용량 제한을 5MB로 두면 될까요?", "등록 API 담당을 자원하고 업로드 용량 기준을 질문했다.", ["decision_execution"]],
  ["박서연", "5MB면 휴대폰 원본 사진이 막혀요. 서버에서 줄이는 쪽이 낫겠습니다. 참고한 이미지 리사이즈 예제 링크 남겨요.", "용량 제한의 문제를 근거와 함께 짚고 참고 자료를 공유했다.", ["information_sharing", "clarity"]],
  ["김하늘", "좋아요. 업로드는 10MB까지 받고 서버에서 1MB로 줄이는 걸로 정할게요. 도윤님 API 명세에 반영 부탁드려요.", "논의를 하나의 기준으로 정리하고 후속 작업 담당자를 지정했다.", ["decision_execution"]],
  ["이도윤", "명세 수정했습니다. /items POST에 photo 필드를 추가했고 응답에 썸네일 주소를 넣었어요. 노션 API 문서 3번 항목 보시면 됩니다.", "바뀐 API 명세 내용과 문서 위치를 구체적으로 알렸다.", ["clarity", "information_sharing"]],
  ["박서연", "로그인 화면 시안 올렸어요. 학번 입력 칸을 첫 화면에 두고 비밀번호 찾기는 아래로 뺐습니다. 의견 주세요.", "화면 시안을 공유하고 구성 이유와 함께 의견을 요청했다.", ["information_sharing"]],
  ["김하늘", "시안 좋아요. 버튼 문구만 로그인으로 통일하면 될 것 같아요. 목요일 저녁에 합쳐서 테스트해 봐요.", "시안에 구체적인 수정 의견을 주고 통합 테스트 일정을 제안했다.", ["clarity", "decision_execution"]],
  ["이도윤", "목요일 21시 테스트 일정 캘린더에 넣었습니다. 체크리스트도 같이 공유할게요.", "정한 테스트 일정을 등록하고 체크리스트 공유를 맡았다.", ["decision_execution", "information_sharing"]],
] as const;
// Stamped 5초 after the first collection window, 5초 apart, so they stay the same across restarts and fall inside the period.
let demoBase = 0;
const demoMessages = async () => {
  demoBase ||= Math.floor(Number((await db.prepare("SELECT MIN(started_at) AS at FROM collection_windows").first<{ at: number }>())?.at ?? Date.now()) / 1000) + 5;
  return demo.map(([name, text], i) => ({ ts: `${demoBase + i * 5}.000000`, user: users.find(user => user.realName === name)!.id, text }))
    .filter(message => Number.parseFloat(message.ts) * 1000 <= Date.now());
};
const demoByText = new Map(demo.map(([, text, summary, tags]) => [text as string, { summary, tags }]));
const send = async (request: Request) => {
  const url = new URL(request.url);
  if (url.hostname === "slack.com" && /conversations\.(history|replies)$/.test(url.pathname)) return Response.json({ ok: true, messages: await demoMessages(), has_more: false, response_metadata: { next_cursor: "" } });
  const body: any = url.pathname === "/api/v1/chat/completions" ? await request.clone().json() : null;
  const response = await provider.send(request);
  if (url.hostname === "api.resend.com") console.log(`\n  인증 코드: ${provider.state.code}\n`);
  if (!body || !response.ok) return response;
  const data: any = await response.json(), output = JSON.parse(data.choices[0].message.content), name = body.response_format.json_schema.name;
  const wire = body.messages[1].content, input = JSON.parse(typeof wire === "string" ? wire : wire[0].text);
  if (name === "teamplanet_evidence_v1") for (const event of output.events) {
    const known = demoByText.get(event.citations[0]?.quote ?? "");
    const selected = new Set(input.selection.selectedCompetencies);
    if (known) Object.assign(event, { summary: known.summary, behaviorTags: known.tags.filter(tag => selected.has(tag)) });
  }
  const assessment = name === "teamplanet_correction_v1" ? output.assessment : name === "teamplanet_assessment_v1" ? output : null;
  if (assessment) {
    const summaryOf = new Map<string, string>((input.evidence ?? []).map((e: any) => [e.id, e.summary]));
    for (const row of assessment.assessments) row.narrative = row.evidenceIds.length ? row.evidenceIds.map((id: string) => summaryOf.get(id)).filter(Boolean).join(" ") : "이 역량에 해당하는 발화를 찾지 못했다.";
    for (const overview of assessment.overviews) {
      const own = assessment.assessments.filter((row: any) => row.studentId === overview.studentId && row.evidenceIds.length).length;
      overview.summary = own ? `선택 역량 ${own}개에서 근거가 관찰된다. 원문을 확인한 뒤 최종 판단한다.` : "관찰된 근거가 없어 판단을 보류한다.";
    }
  }
  data.choices[0].message.content = JSON.stringify(output);
  return Response.json(data);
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
  // Invented personality results for every student (#72) and one avoid request (#73), so 팀 매칭 has something to balance.
  const scores: Record<string, number[]> = { 김하늘: [16, 14, 17, 8, 13], 이도윤: [9, 15, 13, 11, 16], 박서연: [12, 17, 15, 9, 18], 최지호: [18, 11, 9, 13, 12],
    정민준: [7, 13, 16, 14, 10], 강예린: [14, 16, 12, 7, 15], 윤서준: [11, 9, 14, 15, 9], 이지우: [15, 12, 10, 10, 17] };
  for (const [name, [e, a, c, n, o]] of Object.entries(scores)) {
    const hash = (await db.prepare("SELECT access_hash FROM students WHERE id = ?").bind(students[name].id).first<{ access_hash: string | null }>())?.access_hash
      ?? await sha256(randomToken());
    await db.batch([db.prepare("UPDATE students SET access_hash = ? WHERE id = ?").bind(hash, students[name].id),
      db.prepare("INSERT INTO personality_profiles (access_hash, course_id, extraversion, agreeableness, conscientiousness, neuroticism, openness, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(hash, capstone.id, e, a, c, n, o, Date.now())]);
    if (name === "윤서준") await db.prepare("INSERT INTO avoid_requests (access_hash, course_id, student_id) VALUES (?, ?, ?)").bind(hash, capstone.id, students["최지호"].id).run();
  }
  // 2팀: one paper consent recorded.
  await api(`teams/${teams[1].id}/consents/${students["최지호"].id}`, "PUT", { status: "granted", version: consentVersion, evidenceRef: "동의서 4번" });

  const asked = ["피드백은 언제 확인할 수 있나요?", "제 발언 중 분석에서 빼고 싶은 메시지가 있어요. 어떻게 요청하나요?"];
  for (const [i, body] of asked.entries()) {
    const { ticket } = await api("student-inquiries/lookup", "POST", { token: tokens[i] });
    const inquiry = await api("student-inquiries", "POST", { token: tokens[i], ticket, body });
    if (i === 0) await api(`inquiries/${inquiry.id}/answer`, "PUT", { answer: "학기 중간 점검 뒤 교수 검토를 거쳐 공유합니다." });
  }
}

/**
 * 시연용: 수업 7개는 프로젝트 기간·분석 역량·팀 3개·학생 9명·Slack 연결·동의·수집까지 마친 상태로,
 * 자료구조 101반은 기간·수업 시간·분석 역량만 넣어 학생 관리를 처음부터 보여 준다.
 * 객체지향프로그래밍 101반 1팀(김하늘·이도윤·박서연)이 가상 대화 8개를 갖고 있어 바로 분석할 수 있다.
 */
async function demoSeed() {
  const { challengeId } = await api("auth/otp/request", "POST", { email });
  await api("auth/otp/verify", "POST", { challengeId, code: provider.state.code });
  const authorize = new URL(await api<string>("slack/install"));
  await api(`slack/oauth/callback?code=synthetic-code&state=${authorize.searchParams.get("state")}`);
  const { workspace } = await api("slack/connection");
  const day = 86_400_000, now = Date.now();
  const period = { consentVersion, startsAt: new Date(now - 30 * day).toISOString(), endsAt: new Date(now + 60 * day).toISOString() };
  const rubric = { rubricVersion: "communication-v1", selectedCompetencies: ["clarity", "information_sharing", "feedback_alignment", "decision_execution"] };
  const names = ["객체지향프로그래밍 101반", "객체지향프로그래밍 102반", "객체지향프로그래밍 103반", "운영체제 101반", "운영체제 102반", "컴퓨터그래픽스 101반", "컴퓨터그래픽스 102반"];
  // Team names are unique per Slack workspace, so each carries its course's short tag.
  const tags = ["OOP101", "OOP102", "OOP103", "OS101", "OS102", "CG101", "CG102"];
  const pool = [...demoNames];
  for (const [c, name] of names.entries()) {
    const course = await api("courses", "POST", { name });
    await api(`courses/${course.id}/pilot`, "PUT", period);
    await api(`courses/${course.id}/rubric`, "PUT", rubric);
    await api(`courses/${course.id}/inquiry-settings`, "PUT", { days: 7 });
    for (const t of [0, 1, 2]) {
      const team = await api("teams", "POST", { courseId: course.id, workspaceId: workspace.id, name: `${tags[c]} ${t + 1}팀` });
      // 객체지향프로그래밍 101반 1팀 is the team whose demo conversation the analysis reads.
      const members = c === 0 && t === 0 ? ["김하늘", "이도윤", "박서연"] : pool.splice(0, 3);
      const slackIds = members.map(member => users.find(user => user.realName === member)!.id);
      provider.state.channelMembers[team.channelId] = slackIds;
      for (const [i, member] of members.entries()) {
        const student = await api(`courses/${course.id}/students`, "POST", { displayName: member });
        await api(`teams/${team.id}/members/${student.id}`, "PUT", { workspaceId: workspace.id, slackUserId: slackIds[i] });
        await api(`teams/${team.id}/consents/${student.id}`, "PUT", { status: "granted", version: consentVersion, evidenceRef: `동의서 ${t * 3 + i + 1}번` });
      }
      await api(`teams/${team.id}/activate`, "POST", {});
    }
  }
  const ds = await api("courses", "POST", { name: "자료구조 101반", schedule: { days: ["mon", "wed"], startTime: "10:30", endTime: "12:00" } });
  await api(`courses/${ds.id}/pilot`, "PUT", period);
  await api(`courses/${ds.id}/rubric`, "PUT", rubric);
}

try {
  if (await db.prepare("SELECT 1 FROM professors WHERE email = ?").bind(email).first()) console.log("기존 합성 데이터를 사용합니다. 새로 시작하려면 --reset");
  else if (demoMode) { await demoSeed(); console.log("시연 데이터를 넣었습니다: 수업 8개(7개는 팀 3개·학생 9명·동의·수집 완료, 자료구조 101반은 학생 관리용)"); }
  else { await seed(); console.log("합성 데이터를 넣었습니다: 수업 2개, 팀 3개, 학생 8명, 성격 검사 8건, 문의 2건 (1팀은 수집 중)"); }
  console.log(`\n  ${base}/login 에서 ${email} 로 로그인하세요. 처음에는 '비밀번호 재설정'을 선택하세요. 인증 코드는 이 창에 표시됩니다.`);
  console.log("  Slack·메일·모델은 모두 가짜입니다. '연결 관리'는 실제 Slack으로 이동하므로 누르지 마세요. 종료: Ctrl+C\n");
} catch (error) {
  console.error("seed failed:", error);
  clearInterval(clock); clearInterval(outbox); await mf.dispose(); process.exit(1);
}
process.on("SIGINT", async () => { clearInterval(clock); clearInterval(outbox); await mf.dispose(); process.exit(0); });
