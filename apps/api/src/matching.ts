import { personalityFactorLabels, personalityFactors, type PersonalityScores } from "@teamplanet/contracts";

export type MatchStudent = { id: string; scores: PersonalityScores | null };
/** `from` asked not to be in a team with `to`. */
export type AvoidRequest = { from: string; to: string };
export type TeamReport = { teamId: string; size: number; tested: number; violations: number; notes: string[] };

// Deterministic PRNG (mulberry32): same seed, same shuffle, same proposal.
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Requests whose two students share a team; each request counts once. */
export function countViolations(members: readonly string[], avoid: readonly AvoidRequest[]) {
  return violationsIn(members, avoidsOf(avoid));
}
function avoidsOf(avoid: readonly AvoidRequest[]) {
  const map = new Map<string, string[]>();
  for (const r of avoid) if (r.from !== r.to) map.set(r.from, [...map.get(r.from) ?? [], r.to]);
  return map;
}
function violationsIn(members: readonly string[], avoids: Map<string, string[]>) {
  const inTeam = new Set(members);
  return members.reduce((sum, id) => sum + (avoids.get(id)?.filter(to => inTeam.has(to)).length ?? 0), 0);
}

/**
 * #73: spreads students over the given teams. Sizes differ by at most one (the first teams take the remainder).
 * Starting from a seeded shuffle, pairwise swaps that strictly lower the cost are applied until none is left:
 * any avoid conflict outweighs all balance, which is how far each team's factor means sit from the class means.
 * Students without a test count for size only.
 */
export function proposeTeams(students: readonly MatchStudent[], teamIds: readonly string[], avoid: readonly AvoidRequest[], seed: number) {
  if (!teamIds.length) throw new Error("NO_TEAMS");
  const order = [...students].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const next = random(seed);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
  const teams: MatchStudent[][] = teamIds.map(() => []);
  order.forEach((student, i) => teams[i % teamIds.length]!.push(student));

  // Each swap is scored from running per-team sums (O(factors + neighbours)), not by rescanning the teams.
  const means = classMeans(students);
  const teamOf = new Map<string, number>();
  teams.forEach((team, t) => team.forEach(s => teamOf.set(s.id, t)));
  const neighbours = new Map<string, string[]>();
  for (const r of avoid) if (r.from !== r.to) for (const [x, y] of [[r.from, r.to], [r.to, r.from]] as const) neighbours.set(x, [...neighbours.get(x) ?? [], y]);
  const sums = teams.map(team => personalityFactors.map(f => team.reduce((sum, s) => sum + (s.scores?.[f] ?? 0), 0)));
  const counts = teams.map(team => team.filter(s => s.scores).length);
  const balance = (sum: number[], count: number) => count ? personalityFactors.reduce((total, f, k) => total + (sum[k]! / count - means[f]) ** 2, 0) * count : 0;
  const links = (id: string, t: number, except: string) => (neighbours.get(id) ?? []).filter(n => n !== except && teamOf.get(n) === t).length;
  const shifted = (sum: number[], out: MatchStudent, into: MatchStudent) => sum.map((v, k) => v - (out.scores?.[personalityFactors[k]!] ?? 0) + (into.scores?.[personalityFactors[k]!] ?? 0));
  for (let pass = 0, improved = true; improved && pass < 50; pass++) {
    improved = false;
    for (let t1 = 0; t1 < teams.length; t1++) for (let t2 = t1 + 1; t2 < teams.length; t2++) {
      for (let i = 0; i < teams[t1]!.length; i++) for (let j = 0; j < teams[t2]!.length; j++) {
        const a = teams[t1]![i]!, b = teams[t2]![j]!;
        const conflicts = links(a.id, t2, b.id) + links(b.id, t1, a.id) - links(a.id, t1, a.id) - links(b.id, t2, b.id);
        const s1 = shifted(sums[t1]!, a, b), s2 = shifted(sums[t2]!, b, a);
        const c1 = counts[t1]! - +!!a.scores + +!!b.scores, c2 = counts[t2]! - +!!b.scores + +!!a.scores;
        const delta = conflicts * 1e6 + balance(s1, c1) + balance(s2, c2) - balance(sums[t1]!, counts[t1]!) - balance(sums[t2]!, counts[t2]!);
        // Strictly better only (with a tolerance for float noise), so ties keep the seeded order and the search ends.
        if (delta < -1e-9) {
          teams[t1]![i] = b; teams[t2]![j] = a; teamOf.set(a.id, t2); teamOf.set(b.id, t1);
          sums[t1] = s1; sums[t2] = s2; counts[t1] = c1; counts[t2] = c2; improved = true;
        }
      }
    }
  }
  return teamIds.flatMap((teamId, t) => teams[t]!.map(s => ({ studentId: s.id, teamId })));
}

function classMeans(students: readonly MatchStudent[]) {
  const tested = students.flatMap(s => s.scores ? [s.scores] : []);
  return Object.fromEntries(personalityFactors.map(f => [f, tested.length ? tested.reduce((sum, s) => sum + s[f], 0) / tested.length : 0])) as PersonalityScores;
}
function teamMeans(team: readonly MatchStudent[]) {
  const tested = team.flatMap(s => s.scores ? [s.scores] : []);
  return tested.length ? Object.fromEntries(personalityFactors.map(f => [f, tested.reduce((sum, s) => sum + s[f], 0) / tested.length])) as PersonalityScores : null;
}

/** Rule-based, team-level summary for the professor: a factor is named only when the team mean is 3+ points off the class. */
export function describeTeams(students: readonly MatchStudent[], assignments: readonly { studentId: string; teamId: string }[],
  teamIds: readonly string[], avoid: readonly AvoidRequest[]): TeamReport[] {
  const byId = new Map(students.map(s => [s.id, s]));
  const means = classMeans(students);
  return teamIds.map(teamId => {
    const team = assignments.filter(a => a.teamId === teamId).flatMap(a => byId.get(a.studentId) ?? []);
    const violations = countViolations(team.map(s => s.id), avoid);
    const team_ = teamMeans(team);
    const leaning = team_ ? personalityFactors.flatMap(f => team_[f] - means[f] >= 3 ? [`${personalityFactorLabels[f]} 높은 편`]
      : means[f] - team_[f] >= 3 ? [`${personalityFactorLabels[f]} 낮은 편`] : []) : [];
    const notes = [violations ? `회피 요청 충돌 ${violations}건` : "회피 요청 충돌 없음",
      ...(team_ ? leaning.length ? leaning : ["성격 분포 고름"] : [])];
    return { teamId, size: team.length, tested: team.filter(s => s.scores).length, violations, notes };
  });
}
