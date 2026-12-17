import { z } from "zod";
import { competencyKeys } from "./keys";
import { competencyAssessmentSchema, competencyKeySchema, customCompetencyKeySchema } from "./validation";
import { courseIdSchema, dateTimeSchema } from "./api";

export const rubricVersion = "communication-v1" as const;
export const competencyLabels = {
  clarity: "정보 전달의 명료성",
  information_sharing: "정보 공유·협업 지원",
  feedback_alignment: "피드백 수용·상호 조율",
  decision_execution: "의사결정·실행 연결",
} as const satisfies Record<(typeof competencyKeys)[number], string>;

// The stored array is limited to 1~4 items by a DB CHECK (0011), so fixed and custom competencies share four slots.
export const MAX_SELECTED_COMPETENCIES = 4;
export const MAX_CUSTOM_COMPETENCIES = 4;
/** #105: a competency the professor wrote. The description tells the model which behavior to look for. */
export const customCompetencySchema = z.strictObject({
  key: customCompetencyKeySchema,
  label: z.string().trim().min(1).max(30),
  description: z.string().trim().min(1).max(300),
});
export type CustomCompetency = z.infer<typeof customCompetencySchema>;

// No implicit all-four default. Persist this selection in #3/#9 and snapshot it in #16.
// customCompetencies is absent for selections made before #105; every defined custom competency is selected.
export const rubricSelectionSchema = z.strictObject({
  rubricVersion: z.literal(rubricVersion),
  selectedCompetencies: z.array(competencyKeySchema).min(1).max(MAX_SELECTED_COMPETENCIES)
    .refine(keys => new Set(keys).size === keys.length, "Duplicate competency"),
  customCompetencies: z.array(customCompetencySchema).max(MAX_CUSTOM_COMPETENCIES).optional(),
}).superRefine((value, ctx) => {
  const defined = (value.customCompetencies ?? []).map(item => item.key);
  if (new Set(defined).size !== defined.length) ctx.addIssue({ code: "custom", path: ["customCompetencies"], message: "Duplicate custom competency" });
  const customSelected = value.selectedCompetencies.filter(key => key.startsWith("custom_"));
  if (customSelected.length !== defined.length || customSelected.some(key => !defined.includes(key))) {
    ctx.addIssue({ code: "custom", path: ["customCompetencies"], message: "Custom competencies must be defined and selected together" });
  }
});
export type RubricSelection = z.infer<typeof rubricSelectionSchema>;
export type CompetencyKeyValue = RubricSelection["selectedCompetencies"][number];

/** Display name of a competency: the fixed label, or the professor's own name for a custom one. */
export function competencyLabel(key: string, selection?: Pick<RubricSelection, "customCompetencies"> | null) {
  return (competencyLabels as Record<string, string>)[key] ?? selection?.customCompetencies?.find(item => item.key === key)?.label ?? "직접 만든 역량";
}

/**
 * course_rubric_settings.selected_competencies_json stays a JSON array (no migration): fixed keys as strings,
 * custom competencies as their full definition objects, in selection order.
 */
export function storedRubricSelection(selection: RubricSelection) {
  return JSON.stringify(selection.selectedCompetencies.map(key => selection.customCompetencies?.find(item => item.key === key) ?? key));
}
export function parseStoredRubricSelection(version: unknown, json: string | null | undefined) {
  let stored: unknown; try { stored = JSON.parse(json ?? "null"); } catch { stored = null; }
  if (!Array.isArray(stored)) return rubricSelectionSchema.safeParse({ rubricVersion: version, selectedCompetencies: stored });
  const custom = stored.filter((item): item is object => typeof item === "object" && item !== null);
  return rubricSelectionSchema.safeParse({ rubricVersion: version,
    selectedCompetencies: stored.map(item => typeof item === "object" && item !== null ? (item as { key?: unknown }).key : item),
    ...(custom.length ? { customCompetencies: custom } : {}) });
}

// An unset selection is explicit; no implicit all-competencies default.
export const courseRubricResponseSchema = z.strictObject({
  courseId: courseIdSchema, selection: rubricSelectionSchema.nullable(), updatedAt: dateTimeSchema.nullable(),
}).refine(value => (value.selection === null) === (value.updatedAt === null), "Selection and timestamp must be present together");
export type CourseRubricResponse = z.infer<typeof courseRubricResponseSchema>;

/** Semantic guard after JSON parsing; primary-source authorization remains a server check. */
export function assessmentSetSchema(
  selection: RubricSelection,
  studentIds: readonly string[],
  evidenceIds: readonly string[],
) {
  const config = rubricSelectionSchema.parse(selection);
  const students = new Set(studentIds);
  const knownEvidence = new Set(evidenceIds);
  return z.array(competencyAssessmentSchema).superRefine((rows, ctx) => {
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const pair = `${row.studentId}:${row.key}`;
      if (!students.has(row.studentId) || !config.selectedCompetencies.includes(row.key)) {
        ctx.addIssue({ code: "custom", path: [index], message: "Unexpected student or unselected competency" });
      }
      if (seen.has(pair)) ctx.addIssue({ code: "custom", path: [index], message: "Duplicate assessment" });
      seen.add(pair);
      for (const id of [...row.evidenceIds, ...row.counterEvidenceIds]) {
        if (!knownEvidence.has(id)) ctx.addIssue({ code: "custom", path: [index], message: "Unknown evidence ID" });
      }
      if (row.judgement !== "insufficient_evidence" && row.evidenceIds.length === 0) {
        ctx.addIssue({ code: "custom", path: [index], message: "Judgement requires evidence" });
      }
      if (row.judgement === "insufficient_evidence"
        && (row.limitations.length === 0 || !row.requiresHumanReview)) {
        ctx.addIssue({ code: "custom", path: [index], message: "Insufficient evidence requires limitations and human review" });
      }
    }
    for (const student of students) for (const key of config.selectedCompetencies) {
      if (!seen.has(`${student}:${key}`)) ctx.addIssue({ code: "custom", message: `Missing assessment: ${student}:${key}` });
    }
  });
}
