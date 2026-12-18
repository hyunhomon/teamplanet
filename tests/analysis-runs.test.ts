import { afterEach, beforeEach, expect, test } from "bun:test";
import { Hono } from "hono";
import { analysisRoutes } from "../apps/api/src/analysis";
import type { ProtectedEnv } from "../apps/api/src/guard";
import { collectionFixture } from "./helpers/collection";
import * as fixtures from "@teamplanet/contracts/fixtures";
import { analysisRunResponseSchema, jobKey, type QueueEnvelope } from "@teamplanet/contracts";
import { assessRun, extractRunEvidence, prepareRun, withChunkInput } from "@teamplanet/analysis";
import { JobStore, LeaseLost, consumeMessage, type JobContext } from "@teamplanet/queue";
import { createHandlers } from "../apps/consumer/src/index";
import { purgeTeam, requestErasure, withMessageImages } from "@teamplanet/collection";
let f: Awaited<ReturnType<typeof collectionFixture>>, app: Hono<ProtectedEnv>, clock: number, professor: (typeof fixtures.professors)[number];
let send: (url: string, init: RequestInit) => Promise<Response>;
beforeEach(async () => {
  f = await collectionFixture(); clock = f.now(); professor = f.professor;
  f.sqlite.run("INSERT INTO course_rubric_settings VALUES (?, 'communication-v1', '[\"clarity\"]', 1)", [f.course.id]);
  f.sqlite.run("INSERT INTO collection_coverage (request_id, team_id, from_ms, to_ms, status, started_at, updated_at) VALUES (?, ?, ?, ?, 'complete', ?, ?)", [crypto.randomUUID(), f.teamId, f.start, f.start + 200000, clock, clock]);
  app = new Hono<ProtectedEnv>(); app.use("*", async (c, next) => { c.set("professor", professor); await next(); }); app.route("/", analysisRoutes(() => clock));
  send = async () => Response.json({ ok: true, messages: [{ ts: f.slackTs, user: f.userId, text: f.text }], has_more: false });
});
afterEach(() => f.sqlite.close());
const request = () => ({ teamId: f.teamId, from: new Date(f.start).toISOString(), to: new Date(f.start + 200000).toISOString(), timezone: "Asia/Seoul", idempotencyKey: crypto.randomUUID() });
const call = (path: string, body?: unknown, env?: any) => app.request(`https://synthetic${path}`, { method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }, env ?? { DB: f.db });
async function create(body = request(), env?: any) { const response = await call("/analysis-runs", body, env); expect(response.status).toBe(202); return analysisRunResponseSchema.parse(await response.json()); }
const deps = () => ({ db: f.db, now: () => clock, send, tokenKey: f.tokenKey });
async function context(runId: string): Promise<JobContext> {
  const store = new JobStore(f.db, () => clock), key = jobKey({ kind: "analysis.prepare", runId });
  const lease = (await store.claim(key, 0))!;
  return { heartbeat: () => store.heartbeat(lease), checkpoint: name => store.checkpoint(key, name), commit: (name, ref, writes) => store.commit(lease, name, ref, writes) };
}
test("concurrent/retried create is one run+outbox; send failure remains durably queued; new request creates a version", async () => {
  const body = request(); let sends = 0;
  const env = { DB: f.db, WORK_QUEUE: { send: async () => { sends++; throw new Error("synthetic"); } } };
  const [a, b] = await Promise.all([create(body, env), create(body, env)]);
  expect(a.id).toBe(b.id); expect(sends).toBe(1);
  expect(f.sqlite.query("SELECT * FROM analysis_runs").all()).toHaveLength(1);
  expect(f.sqlite.query("SELECT * FROM queue_jobs").all()).toHaveLength(1);
  expect((await call("/analysis-runs", { ...body, timezone: "UTC" })).status).toBe(409);
  const newer = await create(); expect(newer.version).toBe(2); expect(newer.id).not.toBe(a.id);
});
test("owner, timezone, actual course period, incomplete settings/coverage and transactional enqueue failure are enforced", async () => {
  professor = fixtures.professors[1]!; expect((await call("/analysis-runs", request())).status).toBe(404); professor = f.professor;
  expect((await call("/analysis-runs", { ...request(), timezone: "Fake/Zone" })).status).toBe(400);
  expect((await call("/analysis-runs", { ...request(), to: new Date(clock + 1).toISOString() })).status).toBe(409);
  f.sqlite.run("DELETE FROM collection_coverage"); expect((await call("/analysis-runs", request())).status).toBe(409);
  f.sqlite.run("INSERT INTO collection_coverage (request_id, team_id, from_ms, to_ms, status, started_at, updated_at) VALUES (?, ?, ?, ?, 'complete', ?, ?)", [crypto.randomUUID(), f.teamId, f.start, f.start + 200000, clock, clock]);
  f.sqlite.run("CREATE TRIGGER synthetic_enqueue_failure BEFORE INSERT ON queue_jobs BEGIN SELECT RAISE(ABORT, 'synthetic'); END");
  expect((await call("/analysis-runs", request())).status).toBe(409);
  expect(f.sqlite.query("SELECT * FROM analysis_runs").all()).toEqual([]); expect(f.sqlite.query("SELECT * FROM analysis_specs").all()).toEqual([]);
});
test("prepare stores references only, restores chunk input in memory and never fabricates success without model configuration", async () => {
  const run = await create(); await prepareRun(deps(), run.id, await context(run.id));
  const state = analysisRunResponseSchema.parse(await (await call(`/analysis-runs/${run.id}`)).json());
  expect(state.status).toBe("evidence_extraction"); expect(state.valid).toBe(true); expect(state.manifest?.sourceCount).toBe(1); expect(state.manifest?.chunkCount).toBe(1);
  let retained: any;
  await withChunkInput(deps(), run.id, "chunk_0", async (input, check) => { retained = input; expect(input.parts[0]!.text).toBe(f.text); await check(); });
  expect(retained.parts[0].text).toBe("");
  const stored = JSON.stringify([f.sqlite.query("SELECT * FROM analysis_sources").all(), f.sqlite.query("SELECT * FROM analysis_specs").all(), f.sqlite.query("SELECT * FROM job_checkpoints").all()]);
  expect(stored).not.toContain(f.text); expect(stored).not.toContain("data:image"); expect(stored).not.toContain("xoxb");
  const envelope: QueueEnvelope = { version: 1, generation: 0, job: { kind: "analysis.stage", runId: run.id, stage: "evidence_extraction", chunkId: "chunk_0" } };
  await consumeMessage({ id: "synthetic", body: envelope, attempts: 1, ack() {}, retry() {} }, new JobStore(f.db, () => clock), { send: async () => {} } as any, createHandlers(f.db, () => clock));
  const waiting = analysisRunResponseSchema.parse(await (await call(`/analysis-runs/${run.id}`)).json());
  expect(waiting.errors.some(e => e.code === "CONFIG_INVALID")).toBe(true); expect(waiting.status).toBe("failed_provider_auth"); expect(waiting.progress.completedChunks).toBe(0);
  expect((await call(`/analysis-runs/${run.id}/resume`, {})).status).toBe(202);
});
test("server interruption preserves checkpoints; restart cannot promote a withdrawn or cancelled run", async () => {
  const run = await create(), ctx = await context(run.id); let interrupt = true;
  await expect(prepareRun(deps(), run.id, { ...ctx, heartbeat: async () => { if (interrupt) { interrupt = false; throw new LeaseLost(); } } })).rejects.toThrow();
  expect((f.sqlite.query("SELECT status FROM analysis_runs").get() as any).status).toBe("collecting");
  clock += 61000;
  await prepareRun(deps(), run.id, await context(run.id));
  expect(analysisRunResponseSchema.parse(await (await call(`/analysis-runs/${run.id}`)).json()).valid).toBe(true);
  f.sqlite.run("UPDATE consents SET status = 'withdrawn', recorded_at = ?", [clock]);
  const invalid = analysisRunResponseSchema.parse(await (await call(`/analysis-runs/${run.id}`)).json()); expect(invalid.valid).toBe(false); expect(invalid.manifest).toBeNull();
  await expect(withChunkInput(deps(), run.id, "chunk_0", async () => {})).rejects.toThrow();
  expect((await call(`/analysis-runs/${run.id}/resume`, {})).status).toBe(409);
});
test("cancellation fences in-flight prepare and unrelated professor reads; erase cleans all new run tables", async () => {
  const run = await create(); const ctx = await context(run.id);
  await call(`/analysis-runs/${run.id}/cancel`, {});
  await expect(prepareRun(deps(), run.id, ctx)).rejects.toThrow();
  expect((await call(`/analysis-runs/${run.id}/resume`, {})).status).toBe(409);
  professor = fixtures.professors[1]!; expect((await call(`/analysis-runs/${run.id}`)).status).toBe(404); professor = f.professor;
  await requestErasure(f.db, f.teamId, "request", clock); await purgeTeam(f.db, f.teamId, clock);
  expect(f.sqlite.query("SELECT * FROM analysis_specs").all()).toEqual([]); expect(f.sqlite.query("SELECT * FROM analysis_runs").all()).toEqual([]);
});
test("remote edits invalidate old source without inventing a deletion; a fresh run can use the new revision", async () => {
  const old = await create(); await prepareRun(deps(), old.id, await context(old.id));
  send = async () => Response.json({ ok: true, messages: [{ ts: f.slackTs, user: f.userId, text: `${f.text} (합성 수정)`, edited: { ts: `${Math.floor(f.start / 1000) + 150}.000000` } }], has_more: false });
  await expect(withChunkInput(deps(), old.id, "chunk_0", async () => {})).rejects.toThrow();
  await expect(withMessageImages(deps(), f.target, async () => {})).rejects.toThrow("SOURCE_CHANGED");
  expect((f.sqlite.query("SELECT deleted_at FROM message_refs").get() as any).deleted_at).toBeNull();
  const newer = await create(); await prepareRun(deps(), newer.id, await context(newer.id));
  expect(analysisRunResponseSchema.parse(await (await call(`/analysis-runs/${newer.id}`)).json()).valid).toBe(true);
  expect(analysisRunResponseSchema.parse(await (await call(`/analysis-runs/${old.id}`)).json()).valid).toBe(false);
});
test("A production wrapper uses the real run fence: withdrawal during mocked inference never returns evidence", async () => {
  const run = await create(); await prepareRun(deps(), run.id, await context(run.id));
  let paidRequests = 0;
  const model = { apiKey: "synthetic", modelId: "anthropic/claude-haiku-5.5", fetcher: async (url: string, init: RequestInit) => {
    if (url.includes("/generation?")) return Response.json({ data: { id: "gen-synthetic", model: "anthropic/claude-haiku-5.5", provider_name: "Google" } });
    paidRequests++;
    const input = JSON.parse(JSON.parse(init.body as string).messages[1].content[0].text);
    f.sqlite.run("UPDATE consents SET status = 'withdrawn', recorded_at = ?", [clock]);
    return Response.json({ id: "gen-synthetic", model: "anthropic/claude-haiku-5.5", choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ version: input.version, processedPartIds: input.primaryPartIds, events: [], limitations: [] }) } }] });
  } };
  await expect(extractRunEvidence(deps(), model, run.id, "chunk_0")).rejects.toThrow("DATA_INVALIDATED");
  expect(paidRequests).toBe(1);
  await expect(extractRunEvidence(deps(), model, run.id, "chunk_0")).rejects.toThrow();
  expect(paidRequests).toBe(1); // All requests above are injected mocks, never network inference.
});

for (const timing of ["source", "inference"] as const) test(`cancellation during ${timing} fences A before transmission or result return`, async () => {
  const run = await create(); await prepareRun(deps(), run.id, await context(run.id));
  let cancelled = false, paidRequests = 0;
  const originalSend = send;
  if (timing === "source") send = async (url, init) => {
    if (!cancelled) { cancelled = true; expect((await call(`/analysis-runs/${run.id}/cancel`, {})).status).toBe(200); }
    return originalSend(url, init);
  };
  const model = { apiKey: "synthetic", modelId: "anthropic/claude-haiku-5.5", fetcher: async (url: string, init: RequestInit) => {
    if (url.includes("/generation?")) return Response.json({ data: { id: "gen-synthetic", model: "anthropic/claude-haiku-5.5", provider_name: "Google" } });
    paidRequests++;
    const input = JSON.parse(JSON.parse(init.body as string).messages[1].content[0].text);
    if (timing === "inference") expect((await call(`/analysis-runs/${run.id}/cancel`, {})).status).toBe(200);
    return Response.json({ id: "gen-synthetic", model: "anthropic/claude-haiku-5.5", choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ version: input.version, processedPartIds: input.primaryPartIds, events: [], limitations: [] }) } }] });
  } };
  await expect(extractRunEvidence(deps(), model, run.id, "chunk_0")).rejects.toThrow();
  expect(paidRequests).toBe(timing === "source" ? 0 : 1);
});

test("cancellation during the last source check cannot pass the transmission fence", async () => {
  const run = await create(); await prepareRun(deps(), run.id, await context(run.id));
  await withChunkInput({ ...deps(), send: (url, init) => send(url, init) }, run.id, "chunk_0", async (_input, check) => {
    const originalSend = send;
    send = async (url, init) => { await call(`/analysis-runs/${run.id}/cancel`, {}); return originalSend(url, init); };
    await expect(check()).rejects.toThrow();
  });
});

test("B production wrapper restores only cited sources under the real run fence: withdrawal during mocked inference returns nothing", async () => {
  const run = await create(); await prepareRun(deps(), run.id, await context(run.id));
  const metadata = () => Response.json({ data: { id: "gen-synthetic", model: "anthropic/claude-haiku-5.5", provider_name: "Google" } });
  const reply = (content: unknown) => Response.json({ id: "gen-synthetic", model: "anthropic/claude-haiku-5.5", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }] });
  const a = { apiKey: "synthetic", modelId: "anthropic/claude-haiku-5.5", fetcher: async (url: string, init: RequestInit) => {
    if (url.includes("/generation?")) return metadata();
    const input = JSON.parse(JSON.parse(init.body as string).messages[1].content[0].text), p = input.parts[0];
    return reply({ version: input.version, processedPartIds: input.primaryPartIds, limitations: [], events: [{ messageIds: [p.messageId], actorIds: [p.studentId],
      summary: "관찰 가능한 설명 발화가 있다.", behaviorTags: ["clarity"], modality: "text", citations: [{ partId: p.id, start: p.start, end: p.end, quote: p.text }],
      imageCitations: [], limitations: [], requiresHumanReview: true }] });
  } };
  const { events } = await extractRunEvidence(deps(), a, run.id, "chunk_0");
  let paidRequests = 0, withdraw = false, sources: any[] = [];
  const b = { ...a, fetcher: async (url: string, init: RequestInit) => {
    if (url.includes("/generation?")) return metadata();
    paidRequests++;
    const input = JSON.parse(JSON.parse(init.body as string).messages[1].content[0].text); sources = input.sources;
    if (withdraw) f.sqlite.run("UPDATE consents SET status = 'withdrawn', recorded_at = ?", [clock]);
    return reply({ version: input.version, runId: input.runId,
      overviews: input.students.map((s: any) => ({ studentId: s.id, summary: "관찰 결과를 요약했다.", limitations: [], requiresHumanReview: false })),
      assessments: input.candidates.map((c: any) => c.evidenceIds.length
        ? { ...c, judgement: "observed_strength", narrative: "명료한 설명이 관찰된다.", counterEvidenceIds: [], confidence: "medium", limitations: ["합성 실행"], requiresHumanReview: false }
        : { ...c, judgement: "insufficient_evidence", narrative: "관찰 가능한 근거가 없다.", counterEvidenceIds: [], confidence: "low", limitations: ["관찰 기회 없음"], requiresHumanReview: true }) });
  } };
  const result = await assessRun(deps(), b, run.id, events);
  expect(sources.map(s => s.text)).toEqual([f.text]); expect(result.assessment.assessments.every(r => r.requiresHumanReview)).toBe(true);
  withdraw = true;
  await expect(assessRun(deps(), b, run.id, events)).rejects.toThrow("DATA_INVALIDATED");
  expect(paidRequests).toBe(2);
  await expect(assessRun(deps(), b, run.id, events)).rejects.toThrow();
  expect(paidRequests).toBe(2); // All requests above are injected mocks, never network inference.
});
