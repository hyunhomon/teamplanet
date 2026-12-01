import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Badge, Button } from "@baro/ui";
import { competencyLabels, type ResultResponse } from "@teamplanet/contracts";
import { ResultController, judgementLabels } from "../lib/results";
import { limitationLabels } from "../lib/analysis-dashboard";
import ProfessorFinalizationForm from "./ProfessorFinalization";
const limitation = (text: string) => limitationLabels[text] ?? ({ model_interpretation_requires_independent_review: "모델의 해석을 원문과 독립 대조해야 합니다.", image_interpretation_requires_review: "이미지 해석은 교수 확인이 필요합니다." } as Record<string,string>)[text] ?? text;
export function AnalysisHistory({ result }: { result: ResultResponse }) {
  const a = result.artifacts;
  const studentName = (id: string) => result.students.find(s => s.id === id)?.displayName;
  const assessment = (value: typeof a.originalAssessment) => <>
    {value.overviews.map(o => <section key={o.studentId}><h4>{studentName(o.studentId)} · 개요</h4><p>{o.summary}</p>
      {o.requiresHumanReview && <p>교수 검토 필요</p>}<ul>{o.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul></section>)}
    {value.assessments.map(r => <section key={`${r.studentId}:${r.key}`}><h4>{studentName(r.studentId)} · {competencyLabels[r.key]} · {judgementLabels[r.judgement]}</h4><p>{r.narrative}</p>
      {r.requiresHumanReview && <p>교수 검토 필요</p>}<ul>{r.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul></section>)}
  </>;
  const review = (value: typeof a.firstReview) => <>
    <p>{value.decision === "accept" ? "수용" : value.decision === "request_correction" ? "수정 요구" : "사람 검토"}{value.requiresHumanReview && " · 교수 검토 필요"}</p>
    {value.issues.map(i => <p key={i.id}>{studentName(i.studentId)} · {competencyLabels[i.competency]}: {i.instruction}</p>)}
    <ul>{value.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul>
  </>;
  return <details className="result-history"><summary>원래 AI 초안과 독립 검토·수정 이력</summary>
    <div className="result-history-detail">
      <h3>원래 AI 초안</h3>{assessment(a.originalAssessment)}
      <h3>최초 독립 검토</h3>{review(a.firstReview)}
      {a.correction ? <><h3>AI 수정본 · 1회</h3>{assessment(a.correction.assessment)}<h3>최종 독립 재검토</h3>{review(a.finalReview)}</>
        : <p>AI 추가 수정 없이 최초 검토를 최종 검토로 사용했습니다.</p>}
    </div>
  </details>;
}
export default function ResultViewer({ runId, onSignedOut, onFinalized }: { runId: string; onSignedOut(): void; onFinalized?(): void }) {
  const [controller] = useState(() => new ResultController(runId, onSignedOut));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot), result = state.result;
  const [selection, setSelection] = useState<{ rowKey: string; evidenceId: string; label: "근거" | "반례" } | null>(null);
  const evidenceTrigger = useRef<HTMLButtonElement>(null);
  const evidencePane = useRef<HTMLElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const evidenceRegionId = useId();
  const evidenceHeadingId = useId();
  useEffect(() => {
    void controller.load();
    const visibility = () => { if (document.visibilityState === "hidden") controller.clear(); else void controller.load(); };
    document.addEventListener("visibilitychange", visibility);
    return () => { document.removeEventListener("visibilitychange", visibility); controller.dispose(); };
  }, [controller]);
  useEffect(() => {
    if (selection) {
      evidencePane.current?.focus();
      return;
    }
    const trigger = evidenceTrigger.current;
    if (!trigger) return;
    if (trigger.isConnected && !trigger.disabled) trigger.focus();
    else resultsHeading.current?.focus();
    evidenceTrigger.current = null;
  }, [selection]);
  const evidence = selection?.evidenceId === state.evidence?.id ? state.evidence : null;
  const closeEvidence = () => {
    controller.dismissEvidence();
    setSelection(null);
  };
  const refs = (rowKey: string, ids: string[], label: "근거" | "반례") => <div className="result-references">
    <h5>{label}</h5>
    {ids.length === 0 ? <p>해당 근거가 없습니다.</p>
      : <div className="analysis-actions">{ids.map((id, i) => {
        const active = selection?.rowKey === rowKey && selection.evidenceId === id && selection.label === label && (state.busy || evidence !== null);
        return <Button key={id} variant="secondary" className="result-evidence-trigger" data-active={active}
          aria-expanded={active} aria-controls={active ? evidenceRegionId : undefined} disabled={state.busy} onClick={event => {
            evidenceTrigger.current = event.currentTarget;
            setSelection({ rowKey, evidenceId: id, label });
            void controller.openEvidence(id);
          }}>{label} {i + 1} 확인</Button>;
      })}</div>}
  </div>;
  return <section className="analysis-section result-viewer" aria-labelledby="results-title">
    <header className="analysis-section-heading">
      <h2 id="results-title" tabIndex={-1} ref={resultsHeading}>결과와 원문 근거</h2>
      <Button variant="secondary" disabled={state.busy} onClick={() => void controller.load()}>{state.busy && !result ? "현재 원문 검증 중…" : "원문 재검증·결과 새로고침"}</Button>
    </header>
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
    {result && <>
      <p className="analysis-meta">분석 버전 {result.version} · {result.artifacts.snapshot.rubric.rubricVersion} · 검증 {new Date(result.verifiedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} (한국 시각)</p>
      <p className="field-help">관찰한 대화의 정성적 피드백 후보입니다. 관찰 불충분은 실패·낙제가 아닙니다. 최종 판단은 교수가 합니다.</p>
      {result.artifacts.requiresHumanReview && <p className="form-notice">근거·한계·모델 이견을 확인하는 사람 검토가 필요합니다.</p>}
      {result.students.map(student => {
        const overview = result.artifacts.candidate.overviews.find(o => o.studentId === student.id);
        return <article key={student.id} className="result-student">
          <header className="analysis-section-heading">
            <h3>{student.displayName}</h3>
            {result.status === "finalized" && <a className="button secondary" href={`/reports/print?run=${result.runId}&student=${student.id}`} target="_blank" rel="noopener noreferrer">이 학생 리포트 미리보기</a>}
          </header>
          {overview && <><p>{overview.summary}</p>{overview.limitations.length > 0 && <ul>{overview.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul>}</>}
          {result.artifacts.candidate.assessments.filter(row => row.studentId === student.id).map(row => {
            const rowKey = `${student.id}:${row.key}`;
            const selected = selection?.rowKey === rowKey && (state.busy || evidence !== null) ? selection : null;
            return <section className="result-assessment" data-evidence-open={selected !== null} key={row.key}>
              <div className="result-assessment-main">
                <header className="analysis-section-heading">
                  <h4>{competencyLabels[row.key]}</h4>
                  <Badge>{judgementLabels[row.judgement]}</Badge>
                </header>
                <p>{row.narrative}</p>
                <p className="analysis-meta">판단 신뢰도 {({ low: "낮음", medium: "중간", high: "높음" })[row.confidence]}{row.requiresHumanReview && " · 교수 검토 필요"}</p>
                <div className="result-reference-grid">{refs(rowKey, row.evidenceIds, "근거")}{refs(rowKey, row.counterEvidenceIds, "반례")}</div>
                {row.limitations.length > 0 && <div className="result-limitations"><h5>관찰 한계</h5>
                  <ul>{row.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul>
                </div>}
              </div>
              {selected && <section className="result-evidence" ref={evidencePane} id={evidenceRegionId} aria-labelledby={evidenceHeadingId} tabIndex={0}
                onKeyDown={event => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    closeEvidence();
                  }
                }}>
                <header className="result-evidence-heading">
                  <h5 id={evidenceHeadingId}>선택한 {selected.label}</h5>
                  <Button variant="ghost" onClick={closeEvidence}>{selected.label} 닫기</Button>
                </header>
                <div className="result-evidence-body" aria-live="polite">
                  {evidence ? <>
                    <p>{evidence.summary}</p>
                    {evidence.limitations.length > 0 && <ul>{evidence.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul>}
                    <div className="analysis-actions">
                      {evidence.messageIds.map((id,i) => <Button variant="secondary" disabled={state.busy} key={id} onClick={() => void controller.openMessage(id)}>원문·스레드 문맥 {i + 1}</Button>)}
                    </div>
                    {state.context && <section className="result-context" aria-label="허용된 원문 문맥">
                      <h6>허용 기간 안의 원문 문맥</h6>
                      <p className="field-help">승인된 기간의 대화를 텍스트로 표시합니다. 첨부 이미지의 확인 제약은 해당 메시지에 표시합니다.</p>
                      {state.context.messages.map(m => <article key={m.id}>
                        <header><strong>{m.displayName}</strong><time dateTime={m.sentAt}>{new Date(m.sentAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</time></header>
                        <pre>{m.text}</pre>
                        {m.images.map(image => <p className="form-notice" key={image.id}>첨부 이미지 · 접근 제약이나 해석을 확인해야 할 수 있습니다.</p>)}
                        {m.limitations.length > 0 && <ul>{m.limitations.map((l,i) => <li key={i}>{limitation(l)}</li>)}</ul>}
                      </article>)}
                      {state.context.nextAfter && <Button variant="secondary" disabled={state.busy} onClick={() => void controller.openMessage(state.context!.targetId, state.context!.nextAfter!)}>다음 문맥 더 보기</Button>}
                    </section>}
                  </> : <p>선택한 {selected.label}의 원문을 검증하고 있습니다.</p>}
                </div>
              </section>}
            </section>;
          })}
        </article>;
      })}
      <AnalysisHistory result={result} />
      <ProfessorFinalizationForm key={`${result.runId}:${result.artifactHash}:${result.status}`} result={result} onSaved={() => { void controller.load(); onFinalized?.(); }} onSignedOut={onSignedOut} onVerificationFailed={message => controller.reject(message)} />
    </>}
  </section>;
}
