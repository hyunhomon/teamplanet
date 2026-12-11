import { expect, test } from "bun:test";
import { scorePersonality, type PersonalityScores } from "@teamplanet/contracts";
import { countViolations, describeTeams, proposeTeams, type MatchStudent } from "./matching";

const scores = (e: number, a = 12, c = 12, n = 12, o = 12): PersonalityScores => ({ extraversion: e, agreeableness: a, conscientiousness: c, neuroticism: n, openness: o });
const students = (count: number, score = (i: number) => scores(4 + (i * 5) % 17)): MatchStudent[] =>
  Array.from({ length: count }, (_, i) => ({ id: `s${String(i).padStart(2, "0")}`, scores: score(i) }));
const sizes = (assignments: { teamId: string }[], teams: string[]) => teams.map(t => assignments.filter(a => a.teamId === t).length);

test("Mini-IPIP scoring reverses the R items and sums four items per factor", () => {
  expect(scorePersonality(Array(20).fill(3))).toEqual(scores(12));
  // Agreeing with everything: + items give 5, reverse items 1, so every factor is 2*5 + 2*1.
  expect(scorePersonality(Array(20).fill(5))).toEqual(scores(12));
  const extravert = Array(20).fill(3); [0, 10].forEach(i => extravert[i] = 5); [5, 15].forEach(i => extravert[i] = 1);
  expect(scorePersonality(extravert).extraversion).toBe(20);
});

test("a feasible set of avoid requests ends with no conflict, and every student is placed once", () => {
  const list = students(9), teams = ["t1", "t2", "t3"];
  const avoid = [{ from: "s00", to: "s01" }, { from: "s01", to: "s02" }, { from: "s02", to: "s00" }, { from: "s03", to: "s04" }, { from: "s05", to: "s03" }];
  const result = proposeTeams(list, teams, avoid, 7);
  expect(result.map(a => a.studentId).sort()).toEqual(list.map(s => s.id));
  expect(describeTeams(list, result, teams, avoid).reduce((sum, t) => sum + t.violations, 0)).toBe(0);
});

test("an impossible set keeps its conflicts visible instead of hiding them", () => {
  const list = students(3), avoid = [{ from: "s00", to: "s01" }, { from: "s01", to: "s02" }];
  const result = proposeTeams(list, ["only"], avoid, 1);
  const [team] = describeTeams(list, result, ["only"], avoid);
  expect(team!.violations).toBe(2);
  expect(team!.notes[0]).toBe("회피 요청 충돌 2건");
});

test("the same input and seed give the same proposal; ties do not loop", () => {
  const list = students(12, () => scores(12)), teams = ["a", "b", "c"];
  const first = proposeTeams(list, teams, [], 42);
  expect(proposeTeams([...list].reverse(), teams, [], 42)).toEqual(first);
  expect(proposeTeams(list, teams, [], 43)).not.toEqual(first);
});

test("team sizes differ by at most one, the first teams taking the remainder", () => {
  expect(sizes(proposeTeams(students(7), ["a", "b", "c"], [], 3), ["a", "b", "c"])).toEqual([3, 2, 2]);
  expect(sizes(proposeTeams(students(2), ["a", "b", "c"], [], 3), ["a", "b", "c"])).toEqual([1, 1, 0]);
  expect(() => proposeTeams(students(2), [], [], 1)).toThrow();
});

test("balance spreads strong extraverts instead of grouping them", () => {
  const list = students(6, i => scores(i < 2 ? 20 : 4));
  const result = proposeTeams(list, ["a", "b"], [], 5);
  const extravertTeams = result.filter(a => a.studentId === "s00" || a.studentId === "s01").map(a => a.teamId);
  expect(new Set(extravertTeams).size).toBe(2);
  expect(describeTeams(list, result, ["a", "b"], []).every(t => t.notes.includes("성격 분포 고름"))).toBe(true);
});

test("students without a test count toward size only; self requests never count", () => {
  const list: MatchStudent[] = [{ id: "x", scores: null }, { id: "y", scores: null }];
  const [team] = describeTeams(list, proposeTeams(list, ["a"], [{ from: "x", to: "x" }], 9), ["a"], [{ from: "x", to: "x" }]);
  expect(team).toEqual({ teamId: "a", size: 2, tested: 0, violations: 0, notes: ["회피 요청 충돌 없음"] });
  expect(countViolations(["x", "y"], [{ from: "x", to: "y" }, { from: "y", to: "x" }])).toBe(2);
});
