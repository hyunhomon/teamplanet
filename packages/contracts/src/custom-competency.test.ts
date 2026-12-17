import { expect, test } from "bun:test";
import { assessmentSetSchema, competencyLabel, parseStoredRubricSelection, rubricSelectionSchema, storedRubricSelection, type RubricSelection } from "./index";

const mediation = { key: "custom_0a1b2c3d", label: "갈등 중재" };
const selection: RubricSelection = { rubricVersion: "communication-v1", selectedCompetencies: ["clarity", mediation.key], customCompetencies: [mediation] };

test("a professor-made competency is selected together with its definition", () => {
  expect(rubricSelectionSchema.parse(selection)).toEqual(selection);
  // Only custom ones: allowed. A fixed-only selection made before #105 has no customCompetencies at all.
  expect(rubricSelectionSchema.safeParse({ ...selection, selectedCompetencies: [mediation.key] }).success).toBe(true);
  expect(rubricSelectionSchema.safeParse({ rubricVersion: "communication-v1", selectedCompetencies: ["clarity"] }).success).toBe(true);
});

test("custom keys must be defined, selected, unique, well-formed and within limits", () => {
  const reject = (value: unknown) => expect(rubricSelectionSchema.safeParse(value).success).toBe(false);
  reject({ ...selection, customCompetencies: undefined }); // selected but not defined
  reject({ ...selection, selectedCompetencies: ["clarity"] }); // defined but not selected
  reject({ ...selection, customCompetencies: [mediation, mediation], selectedCompetencies: ["clarity", mediation.key, mediation.key] });
  reject({ ...selection, selectedCompetencies: ["clarity", "custom_X"], customCompetencies: [{ ...mediation, key: "custom_X" }] });
  reject({ ...selection, customCompetencies: [{ ...mediation, label: " " }] });
  reject({ ...selection, customCompetencies: [{ ...mediation, label: "가".repeat(31) }] });
  reject({ ...selection, customCompetencies: [{ ...mediation, description: "설명은 받지 않는다" }] });
  const five = Array.from({ length: 5 }, (_, i) => ({ ...mediation, key: `custom_0000000${i}` }));
  reject({ rubricVersion: "communication-v1", selectedCompetencies: five.map(item => item.key), customCompetencies: five });
  // Four slots in total (DB CHECK): four fixed plus one custom is too many, three plus one fits.
  reject({ rubricVersion: "communication-v1", selectedCompetencies: ["clarity", "information_sharing", "feedback_alignment", "decision_execution", mediation.key], customCompetencies: [mediation] });
  expect(rubricSelectionSchema.safeParse({ rubricVersion: "communication-v1", selectedCompetencies: ["clarity", "information_sharing", "feedback_alignment", mediation.key], customCompetencies: [mediation] }).success).toBe(true);
});

test("stored as one JSON array: fixed keys as strings, custom ones as definitions; old rows still read", () => {
  const stored = storedRubricSelection(selection);
  expect(JSON.parse(stored)).toEqual(["clarity", mediation]);
  expect(parseStoredRubricSelection("communication-v1", stored).data).toEqual(selection);
  expect(parseStoredRubricSelection("communication-v1", '["clarity","decision_execution"]').data)
    .toEqual({ rubricVersion: "communication-v1", selectedCompetencies: ["clarity", "decision_execution"] });
  expect(parseStoredRubricSelection("communication-v1", "not json").success).toBe(false);
  expect(parseStoredRubricSelection("communication-v1", null).success).toBe(false);
});

test("labels come from the fixed list or the professor's definition", () => {
  expect(competencyLabel("clarity", selection)).toBe("정보 전달의 명료성");
  expect(competencyLabel(mediation.key, selection)).toBe("갈등 중재");
  expect(competencyLabel(mediation.key, null)).toBe("직접 만든 역량");
});

test("assessment rows must cover each custom competency like a fixed one", () => {
  const student = "student_00000000-0000-4000-8000-000000000001";
  const row = (key: string) => ({ studentId: student, key, judgement: "insufficient_evidence", narrative: "근거 부족", evidenceIds: [], counterEvidenceIds: [],
    confidence: "low", limitations: ["관찰 범위 한계"], requiresHumanReview: true });
  const schema = assessmentSetSchema(selection, [student], []);
  expect(schema.safeParse([row("clarity"), row(mediation.key)]).success).toBe(true);
  expect(schema.safeParse([row("clarity")]).success).toBe(false);
  expect(schema.safeParse([row("clarity"), row(mediation.key), row("custom_ffffffff")]).success).toBe(false);
});
