import { expect, test } from "bun:test";
import { modelProfile, providerPolicy, structuredOutputSchema } from "@teamplanet/ai-core";
import { analysisSnapshotSchema, assessmentOutputJsonSchema, correctionOutputJsonSchema, evidenceOutputJsonSchema, reviewOutputJsonSchema,
  stageReceiptSchema } from "@teamplanet/contracts";

// #113: Claude structured outputs answer HTTP 400 to these keywords, so no stage schema may send them.
const rejected = ["$schema", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "uniqueItems"];
const keywords = (node: unknown, inProperties = false): string[] => {
  if (Array.isArray(node)) return node.flatMap(child => keywords(child));
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) => [...(inProperties ? [] : [key]),
    ...(["const", "enum", "default"].includes(key) ? [] : keywords(value, !inProperties && ["properties", "$defs", "definitions"].includes(key)))]);
};

test("haiku-pilot-v1 pins one ZDR endpoint that supports structured outputs, with no fallback", () => {
  expect(modelProfile).toMatchObject({ version: "haiku-pilot-v1", model: "anthropic/claude-haiku-5.5", provider: "google-vertex/global", providerName: "Google" });
  expect(providerPolicy).toEqual({ only: ["google-vertex/global"], allow_fallbacks: false, require_parameters: true, data_collection: "deny", zdr: true });
});

test("stage schemas sent to the model drop constraints Claude rejects and keep structure", () => {
  for (const schema of [evidenceOutputJsonSchema, assessmentOutputJsonSchema, correctionOutputJsonSchema, reviewOutputJsonSchema]) {
    expect(keywords(schema).some(key => rejected.includes(key))).toBe(true);
    const sent = structuredOutputSchema(schema);
    expect(keywords(sent).filter(key => rejected.includes(key))).toEqual([]);
    expect(JSON.stringify(sent)).toContain("\"additionalProperties\":false");
    expect(JSON.stringify(sent)).toContain("\"pattern\"");
  }
  // A property that happens to share a keyword's name is kept; only its schema is cleaned.
  expect(structuredOutputSchema({ type: "object", properties: { minimum: { type: "integer", minimum: 0 } }, required: ["minimum"], additionalProperties: false }))
    .toEqual({ type: "object", properties: { minimum: { type: "integer" } }, required: ["minimum"], additionalProperties: false });
  expect(structuredOutputSchema({ type: "array", items: { type: "string" }, minItems: 3 })).toEqual({ type: "array", items: { type: "string" }, minItems: 1 });
});

test("runs and receipts saved under qwen-pilot-v1 stay readable", () => {
  const rubric = { rubricVersion: "communication-v1", selectedCompetencies: ["clarity"] };
  expect(analysisSnapshotSchema.parse({ contractVersion: "analysis-stages-v1", rubric, modelProfileVersion: "qwen-pilot-v1", promptVersion: "communication-prompts-v1",
    configuredModel: "qwen/qwen3.5-9b", configuredProvider: "deepinfra/bf16", contextPlanVersion: "qwen-chunks-v1", contextLength: 262144, maxTextBytes: 48000, maxImagesPerChunk: 1 })
    .configuredModel).toBe("qwen/qwen3.5-9b");
  expect(stageReceiptSchema.parse({ generationId: "gen-old", model: "qwen/qwen3.5-9b", resolvedModel: "qwen/qwen3.5-9b-20260310", provider: "DeepInfra",
    requestedProvider: "deepinfra/bf16", promptVersion: "communication-prompts-v1" }).provider).toBe("DeepInfra");
  // Profiles cannot be mixed inside one record.
  expect(() => analysisSnapshotSchema.parse({ contractVersion: "analysis-stages-v1", rubric, modelProfileVersion: "haiku-pilot-v1", promptVersion: "communication-prompts-v1",
    configuredModel: "qwen/qwen3.5-9b", configuredProvider: "deepinfra/bf16", contextPlanVersion: "qwen-chunks-v1", contextLength: 262144, maxTextBytes: 48000, maxImagesPerChunk: 1 })).toThrow();
  expect(() => stageReceiptSchema.parse({ generationId: "gen-mixed", model: "anthropic/claude-haiku-5.5", provider: "DeepInfra",
    requestedProvider: "deepinfra/bf16", promptVersion: "communication-prompts-v1" })).toThrow();
});
