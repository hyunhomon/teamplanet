// OpenRouter public catalog and ZDR endpoint list checked 2026-12-18 (#113); not a paid inference quality test.
export const modelProfile = {
  version: "haiku-pilot-v1",
  model: "anthropic/claude-haiku-5.5",
  // Exact canonical_slug for this alias in OpenRouter's public catalog, checked 2026-12-18.
  canonicalModel: "anthropic/claude-haiku-5.5-20261007",
  // The only ZDR endpoint for this model that also supports structured outputs.
  provider: "google-vertex/global",
  // provider_name OpenRouter reports for that endpoint (catalog and generation metadata).
  providerName: "Google",
  promptVersion: "communication-prompts-v1",
  maxAssessmentCorrections: 1,
} as const;

export const providerPolicy = {
  only: [modelProfile.provider],
  allow_fallbacks: false,
  require_parameters: true,
  data_collection: "deny",
  zdr: true,
} as const;

// Claude structured outputs reject these JSON Schema constraints with HTTP 400. The server still validates
// every model output against the full zod schema, so they are only left out of what the model is sent.
const unsupportedConstraints = new Set(["$schema", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "uniqueItems"]);

/** The response JSON schema as the model may receive it: same structure, without constraints Claude cannot enforce. */
export function structuredOutputSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(structuredOutputSchema);
  if (typeof schema !== "object" || schema === null) return schema;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (unsupportedConstraints.has(key)) continue;
    if (key === "minItems") result[key] = typeof value === "number" && value > 1 ? 1 : value;
    // Property and definition names are data, not keywords: keep every name and clean only its schema.
    else if (["properties", "$defs", "definitions"].includes(key) && typeof value === "object" && value !== null)
      result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, structuredOutputSchema(child)]));
    else if (["const", "enum", "default"].includes(key)) result[key] = value;
    else result[key] = structuredOutputSchema(value);
  }
  return result;
}
