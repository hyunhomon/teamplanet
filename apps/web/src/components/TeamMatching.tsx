import { useState } from "react";
import { apiErrorSchema, matchingApproveResponseSchema, matchingResultSchema, type MatchingAssignment, type MatchingResult, type Student, type Team } from "@teamplanet/contracts";
import { Badge, Button } from "./ui";

async function post(path: string, body: unknown) {
  const response = await fetch(`/v1/${path}`, { method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(20000),
    headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(apiErrorSchema.safeParse(data).data?.error.message ?? "요청을 처리하지 못했습니다. 다시 시도하세요.");
  return data;
}

/**
 * #73: an automatic proposal the professor edits (pick a student, then the team to move to) and approves.
 * Every edit is re-evaluated by the server; approval is refused while any avoid request is broken.
 */
export default function TeamMatching({ courseId, teams, students, disabled, onApproved }: {
  courseId: string; teams: Team[]; students: Student[]; disabled: boolean; onApproved(): void;
}) {
  const [result, setResult] = useState<MatchingResult | null>(null);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const name = (id: string) => students.find(student => student.id === id)?.displayName ?? "";

  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : "요청을 처리하지 못했습니다."); } finally { setBusy(false); }
  }
  const propose = () => run(async () => { setResult(matchingResultSchema.parse(await post(`courses/${courseId}/matching`, {}))); setPicked(""); });
  const move = (teamId: string) => run(async () => {
    const assignments: MatchingAssignment[] = result!.assignments.map(a => a.studentId === picked ? { ...a, teamId } : a);
    setResult(matchingResultSchema.parse(await post(`courses/${courseId}/matching/evaluate`, { assignments })));
    setPicked("");
  });
  const approve = () => run(async () => {
    const { placed } = matchingApproveResponseSchema.parse(await post(`courses/${courseId}/matching/approve`, { assignments: result!.assignments }));
    setResult(null); setNotice(`학생 ${placed}명의 팀 배치를 승인했습니다.`); onApproved();
  });
  const off = disabled || busy;

  return <section className="setup-task" aria-labelledby="matching-title">
    <div className="setup-task-heading matching-heading">
      <h2 id="matching-title" tabIndex={-1}>팀 매칭{result && <span className="setup-count">성격 검사 {result.tested}/{result.total}명</span>}</h2>
      <Button variant={result ? "secondary" : "primary"} disabled={off} onClick={() => void propose()}>{result ? "다시 제안" : "자동 매칭 제안"}</Button>
    </div>
    {result && <>
      <p className="matching-summary"><Badge tone={result.violations ? "danger" : "success"}>{result.violations ? `회피 요청 충돌 ${result.violations}건` : "회피 요청 충돌 없음"}</Badge></p>
      <ul className="matching-teams" aria-label="제안된 팀">
        {teams.map(team => {
          const report = result.teams.find(t => t.teamId === team.id);
          const members = result.assignments.filter(a => a.teamId === team.id);
          const pickedHere = members.some(a => a.studentId === picked);
          return <li key={team.id} className="matching-team" data-conflict={!!report?.violations}>
            <div className="matching-team-head">
              <strong>{team.name}</strong><span>{members.length}명</span>
              {picked && !pickedHere && <Button variant="secondary" disabled={off} onClick={() => void move(team.id)}>{name(picked)} 옮기기</Button>}
            </div>
            <ul className="matching-notes">{report?.notes.map(note => <li key={note}>{note}</li>)}</ul>
            <ul className="setup-student-grid" aria-label={`${team.name} 학생`}>
              {members.map(a => <li key={a.studentId}>
                <button type="button" className="setup-student-chip" data-state={a.studentId === picked ? "pending" : "placed"} aria-pressed={a.studentId === picked}
                  disabled={off} onClick={() => setPicked(current => current === a.studentId ? "" : a.studentId)}>{name(a.studentId)}</button>
              </li>)}
            </ul>
          </li>;
        })}
      </ul>
      <div className="setup-actions">
        <Button variant="secondary" disabled={off} onClick={() => { setResult(null); setPicked(""); }}>취소</Button>
        <Button disabled={off || result.violations > 0} onClick={() => void approve()}>승인</Button>
      </div>
    </>}
    {notice && <p className="form-notice" role="status">{notice}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
