import { z } from "zod";
import { consentTokenSchema, studentIdSchema, teamIdSchema } from "./api";
import { joinCodeSchema } from "./registration";

// #72/#73: personality test and avoid requests feed team matching only, never assessment.
export const personalityFactors = ["extraversion", "agreeableness", "conscientiousness", "neuroticism", "openness"] as const;
export type PersonalityFactor = typeof personalityFactors[number];
export const personalityFactorLabels: Record<PersonalityFactor, string> = {
  extraversion: "외향성", agreeableness: "친화성", conscientiousness: "성실성", neuroticism: "신경성", openness: "개방성",
};
/** Mini-IPIP (Donnellan et al., 2006; IPIP items are public domain), in its published order. `reverse` items score 6 - answer. */
export const miniIpipItems: readonly { text: string; factor: PersonalityFactor; reverse: boolean }[] = [
  { text: "모임에서 분위기를 띄우는 편이다.", factor: "extraversion", reverse: false },
  { text: "다른 사람의 기분에 공감한다.", factor: "agreeableness", reverse: false },
  { text: "해야 할 일을 바로 처리한다.", factor: "conscientiousness", reverse: false },
  { text: "기분이 자주 바뀐다.", factor: "neuroticism", reverse: false },
  { text: "어휘력이 풍부하다.", factor: "openness", reverse: false },
  { text: "말을 많이 하지 않는다.", factor: "extraversion", reverse: true },
  { text: "다른 사람의 문제에 관심이 없다.", factor: "agreeableness", reverse: true },
  { text: "물건을 제자리에 두는 것을 자주 잊는다.", factor: "conscientiousness", reverse: true },
  { text: "대부분의 시간 동안 마음이 편안하다.", factor: "neuroticism", reverse: true },
  { text: "추상적인 개념을 이해하기 어렵다.", factor: "openness", reverse: true },
  { text: "모임에서 여러 사람과 이야기를 나눈다.", factor: "extraversion", reverse: false },
  { text: "다른 사람의 감정을 함께 느낀다.", factor: "agreeableness", reverse: false },
  { text: "정리정돈을 좋아한다.", factor: "conscientiousness", reverse: false },
  { text: "쉽게 속상해한다.", factor: "neuroticism", reverse: false },
  { text: "상상력이 풍부하다.", factor: "openness", reverse: false },
  { text: "여럿이 있을 때 뒤에서 조용히 있는다.", factor: "extraversion", reverse: true },
  { text: "다른 사람에게 별로 관심이 없다.", factor: "agreeableness", reverse: true },
  { text: "일을 엉망으로 만들곤 한다.", factor: "conscientiousness", reverse: true },
  { text: "우울한 기분이 드는 일이 드물다.", factor: "neuroticism", reverse: true },
  { text: "추상적인 생각에는 관심이 없다.", factor: "openness", reverse: true },
];
export const personalityScale = ["전혀 아니다", "아니다", "보통이다", "그렇다", "매우 그렇다"] as const;

const score = z.number().int().min(4).max(20);
export const personalityScoresSchema = z.strictObject(Object.fromEntries(personalityFactors.map(f => [f, score])) as Record<PersonalityFactor, typeof score>);
export type PersonalityScores = z.infer<typeof personalityScoresSchema>;
/** Factor sums of four items each (4-20). */
export function scorePersonality(answers: readonly number[]): PersonalityScores {
  const scores = Object.fromEntries(personalityFactors.map(f => [f, 0])) as PersonalityScores;
  miniIpipItems.forEach((item, i) => { scores[item.factor] += item.reverse ? 6 - answers[i]! : answers[i]!; });
  return scores;
}

export const joinRosterResponseSchema = z.strictObject({ students: z.array(z.strictObject({ id: studentIdSchema, displayName: z.string() })) });
export const joinProfileInputSchema = z.strictObject({
  code: joinCodeSchema, access: consentTokenSchema,
  answers: z.array(z.number().int().min(1).max(5)).length(miniIpipItems.length),
  avoid: z.array(studentIdSchema).max(2).refine(ids => new Set(ids).size === ids.length, "같은 학생을 두 번 고를 수 없습니다."),
});
export const joinProfileResponseSchema = z.strictObject({ scores: personalityScoresSchema });

export const matchingAssignmentSchema = z.strictObject({ studentId: studentIdSchema, teamId: teamIdSchema });
export const matchingProposeSchema = z.strictObject({ seed: z.number().int().min(0).max(2 ** 31 - 1).optional() });
export const matchingAssignmentsSchema = z.strictObject({ assignments: z.array(matchingAssignmentSchema).min(1).max(500) });
/** Team-level only: who asked to avoid whom and anyone's scores never leave the server. */
export const matchingTeamSchema = z.strictObject({
  teamId: teamIdSchema, size: z.number().int(), tested: z.number().int(), violations: z.number().int(), notes: z.array(z.string()),
});
export const matchingResultSchema = z.strictObject({
  // null when the professor's own arrangement was evaluated rather than proposed.
  seed: z.number().int().nullable(), assignments: z.array(matchingAssignmentSchema), teams: z.array(matchingTeamSchema),
  violations: z.number().int(), tested: z.number().int(), total: z.number().int(),
});
export const matchingApproveResponseSchema = z.strictObject({ placed: z.number().int() });
export type MatchingAssignment = z.infer<typeof matchingAssignmentSchema>;
export type MatchingResult = z.infer<typeof matchingResultSchema>;
