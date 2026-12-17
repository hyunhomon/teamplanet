import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Badge, Button } from "./ui";
import { CollectionBadge } from "./CollectionBadge";
import { competencyLabel } from "@teamplanet/contracts";
import { DashboardController, blockLabels, limitationLabels, runningStatuses, statusLabels } from "../lib/analysis-dashboard";
import { workspaceHref, type setupLocation } from "../lib/setup";
import ResultViewer from "./ResultViewer";
import { WorkspaceLink } from "./WorkspaceLink";
const time = (iso: string | null) => iso ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "설정 안 됨";
export default function AnalysisDashboard({ professorId, initialSelection, onSignedOut, replaceSelection }: {
  professorId: string;
  initialSelection: ReturnType<typeof setupLocation>;
  onSignedOut(): void;
  replaceSelection(href: string): void;
}) {
  const [controller] = useState(() => {
    // Access can itself throw when browser storage is disabled; the controller blocks creation safely.
    let storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
    try { storage = window.sessionStorage; } catch { storage = { getItem() { return null; }, setItem() { throw Error(); }, removeItem() { throw Error(); } }; }
    return new DashboardController(onSignedOut, professorId, storage, fetch, initialSelection);
  });
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const autoPreviewed = useRef("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    void controller.load();
    const timer = setInterval(() => {
      setNow(Date.now());
      const run = controller.getSnapshot().run;
      if (document.visibilityState === "visible" && run && runningStatuses.has(run.status)) void controller.poll();
      const history = controller.getSnapshot().history;
      if (document.visibilityState === "visible" && history && ["pending", "running", "retry"].includes(history.status)) void controller.pollHistory();
    }, 5000);
    const refresh = () => { if (document.visibilityState === "visible") void controller.load(); };
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); controller.dispose(); };
  }, [controller]);
  const waiting = Math.max(0, Math.ceil((state.retryAt - now) / 1000)), disabled = state.busy || waiting > 0;
  const team = state.teams.find(t => t.team.id === state.teamId), run = state.run;
  // 수업 > 팀: the course is chosen first, then one of its teams.
  const courses = [...new Map(state.teams.map(t => [t.team.courseId, t.courseName])).entries()];
  const [chosenCourse, setChosenCourse] = useState(initialSelection.courseId ?? "");
  const selectedCourseId = team?.team.courseId ?? (courses.some(([id]) => id === chosenCourse) ? chosenCourse : courses.length === 1 ? courses[0]![0] : "");
  const courseTeams = state.teams.filter(t => t.team.courseId === selectedCourseId);
  // Clicking a team shows its latest run, the same as choosing it in 실행 이력, once the dashboard is idle
  // (the team's own checks run first). A saved, unconfirmed request keeps its recovery path instead.
  // A link with a team but no run opens that team's latest run too.
  const openLatestFor = useRef(initialSelection.runId ? "" : initialSelection.teamId ?? "");
  function openTeam(teamId: string) {
    const current = controller.getSnapshot();
    // Clicking the team already shown changes nothing in state, so open its latest run here.
    if (current.teamId === teamId) {
      if (!current.run && !current.saved && current.runs[0]) return controller.selectRun(current.runs[0].id);
      return;
    }
    openLatestFor.current = teamId;
    return controller.selectTeam(teamId);
  }
  useEffect(() => {
    if (!openLatestFor.current || state.busy || state.stale) return;
    if (openLatestFor.current !== state.teamId || state.run || state.saved || state.error) { if (state.run || state.saved || state.error) openLatestFor.current = ""; return; }
    const latest = state.runs[0];
    if (!latest) return;
    openLatestFor.current = "";
    void controller.selectRun(latest.id);
  }, [state.busy, state.stale, state.teamId, state.run, state.saved, state.error, state.runs, controller]);
  function chooseCourse(courseId: string) {
    setChosenCourse(courseId);
    if (team?.team.courseId === courseId) return;
    controller.clearTeam();
    const only = state.teams.filter(t => t.team.courseId === courseId);
    if (only.length === 1) void openTeam(only[0]!.team.id);
  }
  useEffect(() => {
    if (state.stale || state.busy) return;
    replaceSelection(workspaceHref("analysis", { courseId: selectedCourseId, teamId: state.teamId, runId: state.run?.id }));
  }, [selectedCourseId, state.teamId, state.run?.id, state.stale, state.busy, replaceSelection]);
  const cannotResume = run?.errors.some(error => ["PROVIDER_OUTCOME_UNKNOWN", "MODEL_INVALID", "CONTEXT_LIMIT", "STAGE_INVALID"].includes(error.code));
  const preview = state.preview, fresh = preview && now - Date.parse(preview.checkedAt) <= 60000;
  const ready = !!team?.selection && !!team.startsAt && !!team.endsAt;
  // The period is always the team project period, so check it once per team without asking.
  useEffect(() => {
    if (!team || !ready || state.busy || state.stale || autoPreviewed.current === team.team.id) return;
    autoPreviewed.current = team.team.id;
    void controller.previewTeam();
  }, [team, ready, state.busy, state.stale, controller]);
  const checked = !!team && autoPreviewed.current === team.team.id && !state.busy;
  // The server only runs on a preview under a minute old, so refresh an older one right before running.
  async function runAnalysis() {
    if (!fresh) await controller.previewTeam();
    const latest = controller.getSnapshot();
    if (latest.preview?.allowed && !latest.error) await controller.create();
  }
  const periodSection = team && <section className="analysis-section" aria-labelledby="period-title">
    <header className="analysis-section-heading">
      <h2 id="period-title">분석</h2>
      <CollectionBadge status={team.team.collectionStatus} />
    </header>
    <dl className="analysis-facts">
      <div><dt>학생 동의</dt><dd>재확인 {team.confirmed}명 / 참가자 {team.members}명{team.unmapped > 0 && ` · 계정 미연결 ${team.unmapped}명`}</dd></div>
      <div><dt>선택 역량</dt><dd>{team.selection ? team.selection.selectedCompetencies.map(k => competencyLabel(k, team.selection)).join(" · ") : "미설정"}</dd></div>
    </dl>
    {team.team.collectionStatus !== "active" && <p className="form-notice">현재 신규 수집은 중지돼 있습니다. 이전에 허용된 구간은 분석할 수 있습니다.</p>}
    {!ready ? <div className="form-error">
      <p>수업 기간과 선택 역량을 먼저 설정하세요.</p>
      <WorkspaceLink className="text-link" href={workspaceHref("setup", { courseId: team.team.courseId })}>수업 관리로 이동</WorkspaceLink>
    </div> : checked && !state.range && !state.error && <p className="form-notice">학생 동의를 받고 수집을 시작한 뒤 분석할 수 있습니다. 분석은 수집을 시작한 때부터 지금까지의 대화를 봅니다.</p>}
    {ready && (!checked || state.range) && <Button disabled={disabled || state.stale || !!preview && !preview.allowed || !!state.saved || !!run && runningStatuses.has(run.status)}
      onClick={() => void runAnalysis()}>분석 실행</Button>}
    {preview && <div className="analysis-preview" aria-live="polite"><h3>분석 준비 상태</h3>
      <p>수집 확인: {preview.coverage.status === "complete" ? "전체 기간 확인 완료" : "전체 기간 확인 미완료"} · 마지막 확인 {time(preview.coverage.asOf)}</p>
      <dl className="analysis-metrics"><div><dt>메시지 참조</dt><dd>{preview.coverage.sources}</dd></div><div><dt>원문 재확인 필요</dt><dd>{preview.coverage.unverifiedSources}</dd></div>
        <div><dt>이미지 참조 / 제약</dt><dd>{preview.coverage.imageReferences} / {preview.coverage.imageLimitations}</dd></div><div><dt>기간 밖 시작 스레드 / 제외</dt><dd>{preview.coverage.threadRootsOutsidePeriod} / {preview.coverage.excluded}</dd></div></dl>
      <p>실행에 적용할 서버 선택: {preview.selection?.selectedCompetencies.map(k => competencyLabel(k, preview.selection)).join(" · ") ?? "미설정"}</p>
      {preview.reasons.length > 0 && <ul className="analysis-blocks">{preview.reasons.map(r => <li key={r}>{blockLabels[r]}</li>)}</ul>}
      {preview.reasons.length > 0 && preview.reasons.every(r => ["COVERAGE_INCOMPLETE", "NO_DATA"].includes(r)) && <div className="analysis-preview-actions"><button className="button secondary"
        disabled={disabled || !!state.history && ["pending", "running", "retry"].includes(state.history.status)} onClick={() => void controller.collectHistory()}>기간 대화 확인</button></div>}
      {state.history && <p role="status">수집 확인: {state.history.status === "completed" ? "완료" : state.history.status === "dead" ? "중단" : "진행 중"} · {state.history.coverage === "complete" ? "전체 기간 확인" : "전체 기간 확인 전"}</p>}
      {preview.coverage.limitations.length > 0 && <ul className="field-help">{preview.coverage.limitations.map(l => <li key={l}>{limitationLabels[l] ?? "수집 과정에서 추가 제약이 기록됐습니다. 실행 후 교수 검토에서 한계를 확인하세요."}</li>)}</ul>}
    </div>}
  </section>;
  return <div className="analysis-dashboard">
    <div className="workspace-tools">
      <label className="setup-choice workspace-tools-field">수업
        <span className="workspace-select">
          <select value={selectedCourseId} disabled={disabled || !state.teams.length} onChange={event => chooseCourse(event.target.value)}>
            <option value="" disabled>수업 선택</option>
            {courses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </span>
      </label>
      <Button variant="secondary" disabled={disabled} onClick={() => void controller.load()}>새로고침</Button>
    </div>
    {selectedCourseId && <div className="analysis-team-picker" role="group" aria-label="팀">
      {courseTeams.map(t => <button key={t.team.id} type="button" className="analysis-team-choice" aria-pressed={t.team.id === state.teamId}
        disabled={disabled && t.team.id !== state.teamId} onClick={() => void openTeam(t.team.id)}>
        <strong>{t.team.name}</strong><span>{t.members}명</span>
      </button>)}
      {!courseTeams.length && <p>이 수업에는 아직 팀이 없습니다.</p>}
    </div>}
    {waiting > 0 && <p role="status">{waiting}초 후 다시 확인할 수 있습니다.</p>}
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
    {state.stale && state.run && <p className="form-error">아래 진행은 마지막으로 확인한 상태입니다. 최신 상태를 다시 확인하세요.</p>}
    {state.notice && <p className="form-notice" role="status">{state.notice}</p>}
    {state.saved && <div className="analysis-recovery"><p>{state.saved.runId ? "이 브라우저에 보존한 실행이 있습니다." : "응답이 확인되지 않은 실행 요청이 있습니다. 새 요청을 만들기 전에 같은 요청을 확인하세요."}</p>
      <button className="button secondary" disabled={disabled} onClick={() => void controller.create(true)}>{state.saved.runId ? "보존한 실행 보기" : "같은 실행 요청 확인"}</button></div>}
    {!state.stale && !state.teams.length && !state.busy && !state.error && <section className="analysis-empty" aria-labelledby="analysis-empty-title">
      <h2 id="analysis-empty-title">아직 분석할 팀이 없습니다</h2>
      <p>수업 관리에서 팀과 공식 Slack 채널을 등록하면 분석할 팀을 선택할 수 있습니다.</p>
      <WorkspaceLink className="button secondary" href={workspaceHref("setup")}>수업 관리로 이동</WorkspaceLink>
    </section>}
    {!team && state.teams.length > 0 && !state.busy && !state.error && <p className="analysis-empty">{selectedCourseId ? "분석할 팀을 눌러 주세요." : "분석할 수업을 먼저 골라 주세요."}</p>}
    {state.teams.length > 0 && <>
      {run && <section className="analysis-section" aria-labelledby="run-title">
        <header className="analysis-section-heading"><h2 id="run-title">분석 버전 {run.version}</h2>
          <Badge role="status" tone={run.status === "finalized" ? "success" : "neutral"}>{statusLabels[run.status]}</Badge>
        </header>
        <p>{time(run.from)} — {time(run.to)} · {run.timezone}</p><p>실행에 고정된 역량: {run.snapshot.rubric.selectedCompetencies.map(k => competencyLabel(k, run.snapshot.rubric)).join(" · ")}</p>
        <ol className="analysis-stages">{(["queued", "collecting", "evidence_extraction", "assessment", "review", "awaiting_professor"] as const).map(s => <li key={s} aria-current={run.status === s ? "step" : undefined}>{statusLabels[s]}</li>)}</ol>
        <p aria-live="polite">확인된 원문 {run.progress.sources}개 · A 처리 단위 {run.progress.completedChunks}/{run.progress.chunks}개</p>
        {run.status === "blocked_provider_billing" && <p className="form-error">실제 공급자 402로 중단됐습니다. 운영자가 공급자 잔액·키 제한·동시 요청 제한을 확인해야 합니다.</p>}
        {run.status === "failed_provider_auth" && <p className="form-error">공급자 인증을 확인해야 합니다. 운영자에게 요청하세요.</p>}
        {run.status === "rate_limited" && <p className="form-notice">공급자 요청 속도 제한입니다. 서버의 재시도 예약을 기다린 뒤 최신 상태를 확인하세요.</p>}
        {run.status === "failed_model" && <p className="form-error">모델의 출력 형식·문맥 한도 또는 공급자 처리 오류입니다. 운영자가 원인을 확인한 뒤 재개 가능 여부를 확인하세요.</p>}
        {run.status === "failed_data" && <p className="form-error">원문 변경·동의 철회·삭제 또는 접근 불가로 이 실행을 사용할 수 없습니다. 원인을 확인한 뒤 새 버전이 필요합니다.</p>}
        {run.errors.some(error => error.code === "PROVIDER_OUTCOME_UNKNOWN") && <p className="form-error">외부 모델 요청의 처리 결과를 확인할 수 없어 자동 재전송을 중지했습니다. 운영자가 공급자 기록을 확인한 뒤 새 분석 여부를 결정해야 합니다.</p>}
        {run.errors.some(error => error.code === "CONFIG_INVALID") && <p className="form-error">분석 Worker의 모델·API 키 설정을 확인해야 합니다. 운영자에게 요청하세요.</p>}
        {run.errors.some(error => error.code === "PROVIDER_RECEIPT_UNAVAILABLE") && <p className="form-notice">모델 결과는 보존됐으며 실제 공급자 확인만 재시도합니다. 같은 모델 요청을 다시 보내지 않습니다.</p>}
        {run.errors.some(e => e.code === "HANDLER_UNREGISTERED") && <p className="form-notice">분석 서비스를 준비 중입니다. 운영자에게 재개 가능 여부를 확인하세요.</p>}
        {run.errors.filter(e => e.code !== "HANDLER_UNREGISTERED").map((e, i) => <p className="field-help" key={`${e.code}:${i}`}>{e.code === "DATA_INVALIDATED" ? "입력이 무효화됐습니다." : e.code === "CONTEXT_LIMIT" ? "모델 문맥의 기술적 한도를 확인하세요." : e.code === "SOURCE_UNAVAILABLE" ? "Slack 원문에 접근할 수 없습니다." : "서버에서 처리 오류를 기록했습니다."} {e.retryable ? "서버 재시도 예정입니다." : "운영자 확인이 필요합니다."}</p>)}
        {run.status === "awaiting_professor" && <p className="form-notice">분석이 교수 검토 단계에 도달했습니다. 최종 평가 전 원문 근거와 한계에 대한 교수 검토가 필요합니다.</p>}
        <div className="analysis-actions"><button className="button secondary" disabled={disabled} onClick={() => void controller.poll()}>실행 상태 확인</button>
          {!["awaiting_professor", "finalized", "cancelled"].includes(run.status) && <button className="button secondary" disabled={disabled || state.stale} onClick={() => void controller.action("cancel")}>실행 취소</button>}
          {!["awaiting_professor", "finalized", "cancelled", "failed_data"].includes(run.status) && !runningStatuses.has(run.status) && !cannotResume && <button className="button secondary" disabled={disabled || state.stale} onClick={() => void controller.action("resume")}>재개 가능 여부 확인</button>}
          {run.errors.some(e => e.code === "HANDLER_UNREGISTERED") && <button className="button secondary" disabled={disabled || state.stale} onClick={() => void controller.action("resume")}>처리 연결 후 재개</button>}
          {!runningStatuses.has(run.status) && <button className="button secondary" disabled={disabled || state.stale} onClick={() => controller.newVersion()}>새 분석 버전 준비</button>}</div>
        <p className="field-help">분석 후보는 교수의 최종 확정이 아닙니다.</p>
      </section>}
      {run && ["awaiting_professor", "finalized"].includes(run.status) && <ResultViewer key={run.id} runId={run.id} onSignedOut={onSignedOut} onFinalized={() => void controller.poll()} />}
      {periodSection}
      {team && <section className="analysis-section" aria-labelledby="history-title"><h2 id="history-title">실행 이력</h2>
        {!state.runs.length && <p>이 팀의 분석 실행이 아직 없습니다.</p>}
        {state.runs.length > 0 && <ul className="analysis-history">{state.runs.map(r => {
          const current = r.id === run?.id;
          return <li key={r.id} data-current={current}>
            <button className="analysis-history-link" disabled={disabled} onClick={() => void controller.selectRun(r.id)}>
              <strong>버전 {r.version}</strong><span>{time(r.from)} — {time(r.to)}</span>
            </button>
            <Badge>{statusLabels[current ? run.status : r.status]}</Badge>
            {current && <span className="analysis-current-run">선택한 실행</span>}
          </li>;
        })}</ul>}
        {state.nextBefore && <button className="button secondary" disabled={disabled} onClick={() => void controller.more()}>이전 실행 더 보기</button>}
      </section>}
    </>}
  </div>;
}
