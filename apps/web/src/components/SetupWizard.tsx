import { useEffect, useRef, useState, useSyncExternalStore, type SubmitEvent } from "react";
import { Badge, Button, TextField } from "./ui";
import {
  courseSchema, createCourseSchema, createStudentSchema, studentSchema, createTeamSchema, teamSchema,
  coursePilotSchema, coursePilotResponseSchema, setTeamMemberSchema, teamMemberSchema,
  setConsentSchema, consentSchema, inviteTeamResponseSchema, activateTeamResponseSchema,
  collectionStatusResponseSchema, competencyLabels, competencyKeys, rubricSelectionSchema, courseRubricResponseSchema,
} from "@teamplanet/contracts";
import { SetupController, workspaceHref, activationReasons, oauthMessages, type setupLocation, type Schema, type SetupState } from "../lib/setup";
import ConsentInvitation from "./ConsentInvitation";
import ProfessorInquiries from "./ProfessorInquiries";
import { WorkspaceLink } from "./WorkspaceLink";

type SetupView = "setup" | "participants" | "inquiries";
type SetupProps = { state: SetupState; controller: SetupController; disabled: boolean };

const competencyDescriptions = {
  clarity: "목표·요청·제약을 상대가 이해하도록 전달하는지 살펴봅니다.",
  information_sharing: "필요한 정보를 공유하고 다른 팀원의 협업을 돕는지 살펴봅니다.",
  feedback_alignment: "피드백을 이해하고 의견 차이를 조율하는지 살펴봅니다.",
  decision_execution: "논의를 결정과 후속 실행으로 연결하는지 살펴봅니다.",
};
const collectionLabels = { active: "수집 중", inactive: "수집 비활성", paused: "수집 중지" };
const consentLabels = { pending: "미동의", granted: "오프라인 동의 확보", declined: "동의 거절", withdrawn: "동의 철회" };
const connectionLabels = { not_connected: "미연결", connected: "연결됨", insufficient_scope: "권한 부족", revoked: "연결 철회" };

function SetupNextStep({ state }: { state: SetupState }) {
  if (state.busy || state.error || !state.connection) return null;
  const href = workspaceHref("setup", state);
  if (state.connection.status !== "connected") return <WorkspaceLink href={`${href}#slack-setup-title`}>Slack 연결 상태 확인</WorkspaceLink>;
  if (!state.teamId || !state.pilot?.startsAt || !state.pilot.endsAt || !state.pilot.policyApproved) {
    return <WorkspaceLink href={`${href}#course-setup-title`}>수업과 공식 채널 설정</WorkspaceLink>;
  }
  if (!state.rubric?.selection) return <WorkspaceLink href={`${href}#rubric-title`}>분석 역량 선택</WorkspaceLink>;
  if (state.collection?.collectionStatus === "active") return <WorkspaceLink href={workspaceHref("analysis", state)}>팀 분석 열기</WorkspaceLink>;
  return <WorkspaceLink href={`${href}#activate-title`}>수집 활성화 조건 확인</WorkspaceLink>;
}

function SetupForm<T>({ title, fields, schema, submit, disabled, primary = false }: {
  title: string;
  fields: { name: string; label: string; hint?: string; optional?: boolean }[];
  schema: Schema<T>;
  submit(data: T): Promise<unknown>;
  disabled: boolean;
  primary?: boolean;
}) {
  const [error, setError] = useState("");
  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    for (const field of fields) if (field.optional && !values[field.name]) delete values[field.name];
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      setError("입력 형식을 확인해 주세요.");
      return;
    }
    setError("");
    void submit(parsed.data);
  }

  return (
    <form className="setup-edit" onSubmit={onSubmit} aria-label={title}>
      <fieldset disabled={disabled}>
        <div className="setup-fields">
          {fields.map(field => <TextField key={field.name} label={field.label} hint={field.hint} name={field.name} required={!field.optional} maxLength={254} />)}
        </div>
        <Button variant={primary ? "primary" : "secondary"} type="submit">{title}</Button>
      </fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  );
}

function ScopeControls({ state, controller, disabled, view }: SetupProps & { view: SetupView }) {
  return (
    <div className="setup-scope">
      <label className="setup-choice">
        수업
        <select disabled={disabled || !state.courses.length} value={state.courseId} onChange={event => void controller.select(event.target.value)}>
          <option value="">{state.courses.length ? "수업 선택" : state.busy ? "수업 확인 중…" : "등록된 수업 없음"}</option>
          {state.courses.map(course => <option key={course.id} value={course.id}>{course.name}</option>)}
        </select>
      </label>
      {view !== "inquiries" && state.courseId && (
        <label className="setup-choice">
          공식 채널 팀
          <select disabled={disabled || !state.teams.length} value={state.teamId} onChange={event => void controller.select(state.courseId, event.target.value)}>
            <option value="">{state.teams.length ? "팀 선택" : state.busy ? "팀 확인 중…" : "등록된 팀 없음"}</option>
            {state.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

function RubricSettings({ state, controller, disabled }: SetupProps) {
  const [selected, setSelected] = useState<string[]>(() => state.rubric?.selection?.selectedCompetencies ?? []);
  const [message, setMessage] = useState("");
  useEffect(() => {
    setSelected(state.rubric?.selection?.selectedCompetencies ?? []);
  }, [state.rubric]);

  function save() {
    const parsed = rubricSelectionSchema.safeParse({ rubricVersion: "communication-v1", selectedCompetencies: selected });
    if (!parsed.success) {
      setMessage("역량을 1개 이상 직접 선택하세요.");
      return;
    }
    setMessage("");
    void controller.mutate(`courses/${state.courseId}/rubric`, courseRubricResponseSchema, parsed.data, "PUT", "분석 역량을 저장했습니다.");
  }

  return (
    <section className="setup-task" aria-labelledby="rubric-title">
      <h2 id="rubric-title" tabIndex={-1}>분석 역량</h2>
      <p>새 분석에 사용할 역량을 1~4개 선택하세요. 이미 실행한 분석의 평가 기준은 유지됩니다.</p>
      <p className="setup-saved">저장된 역량 · {state.rubric?.selection ? state.rubric.selection.selectedCompetencies.map(key => competencyLabels[key]).join(", ") : "미설정"}</p>
      <fieldset className="setup-rubric" disabled={disabled}>
        <legend>분석에 사용할 역량</legend>
        {competencyKeys.map(key => (
          <label className="setup-check" key={key}>
            <input type="checkbox" checked={selected.includes(key)} onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
            <span><strong>{competencyLabels[key]}</strong><span>{competencyDescriptions[key]}</span></span>
          </label>
        ))}
      </fieldset>
      <Button variant="secondary" disabled={disabled} onClick={save}>분석 역량 저장</Button>
      <p className="setup-feedback" role="status">{message}</p>
    </section>
  );
}

function CourseSettings({ state, controller, disabled, now }: SetupProps & { now: number }) {
  const team = state.teams.find(item => item.id === state.teamId);
  const reasons = activationReasons(state, now);

  return (
    <>
      <section className="setup-task" aria-labelledby="slack-setup-title">
        <div className="setup-task-heading">
          <div>
            <h2 id="slack-setup-title" tabIndex={-1}>Slack 워크스페이스 연결</h2>
            <p>수업에서 사용할 워크스페이스에 TeamPlanet을 설치하세요.</p>
          </div>
          <p className="setup-status">
            <Badge tone={state.connection?.status === "connected" ? "success" : "neutral"}>{state.connection ? connectionLabels[state.connection.status] : "연결 상태 미확인"}</Badge>
            {state.connection && ` · ${state.connection.workspace?.name ?? "연결된 워크스페이스 없음"}`}
          </p>
        </div>
        {!!state.connection?.missingScopes.length && <p className="form-error">필요한 권한: {state.connection.missingScopes.join(", ")}</p>}
        <a className={`button ${state.connection?.status === "connected" ? "secondary" : "primary"}`} href="/v1/slack/install">Slack 연결·권한 다시 설정</a>
      </section>

      <section className="setup-task" aria-labelledby="course-setup-title">
        <h2 id="course-setup-title" tabIndex={-1}>수업과 공식 채널</h2>
        {!state.busy && !state.error && !state.courses.length && <p>등록된 수업이 없습니다. 먼저 수업을 만드세요.</p>}
        <SetupForm title="수업 만들기" fields={[{ name: "name", label: "수업 이름" }]} schema={createCourseSchema} disabled={disabled}
          primary={!state.courses.length} submit={data => controller.mutate("courses", courseSchema, data)} />
        {state.courseId && <>
          <div className="setup-subtask">
            <h3>동의서와 수업 기간</h3>
            <p>운영자가 승인한 동의서 버전을 입력하세요. 데이터 전송 안내와 종이 동의서에 적힌 버전이 같아야 합니다.</p>
            <dl className="setup-facts">
              <div><dt>담당 교수</dt><dd>{state.pilot?.professorEmail ?? "확인 중"}</dd></div>
              <div><dt>현재 동의서</dt><dd>{state.pilot?.consentVersion ?? "미설정"} · {state.pilot?.policyApproved ? "운영자 승인 버전" : "정책 미확인"}</dd></div>
              <div><dt>시작 시각</dt><dd>{state.pilot?.startsAt ?? "미설정"}</dd></div>
              <div><dt>종료 시각</dt><dd>{state.pilot?.endsAt ?? "미설정"}</dd></div>
            </dl>
            <SetupForm key={state.courseId} title="동의서·수업 기간 저장" fields={[
              { name: "consentVersion", label: "승인된 동의서 버전" },
              { name: "startsAt", label: "실제 수업 시작 시각 (UTC ISO 형식)", hint: "예: 2027-02-28T09:00:00.000Z" },
              { name: "endsAt", label: "실제 수업 종료 시각 (UTC ISO 형식)" },
            ]} schema={coursePilotSchema} disabled={disabled}
              submit={data => controller.mutate(`courses/${state.courseId}/pilot`, coursePilotResponseSchema, data, "PUT")} />
          </div>
          <div className="setup-subtask">
            <h3>팀과 공식 채널</h3>
            {state.connection?.status !== "connected" && <p>팀을 등록하려면 먼저 Slack을 연결하세요.</p>}
            <SetupForm key={state.courseId} title="팀·공식 채널 등록" fields={[
              { name: "name", label: "팀 이름" },
              { name: "channelId", label: "기존 공개 채널 ID (비우면 새 채널 생성)", optional: true },
            ]} schema={{ safeParse: data => createTeamSchema.safeParse({ ...(data as object), courseId: state.courseId, workspaceId: state.connection?.workspace?.id }) }}
              disabled={disabled || state.connection?.status !== "connected"} submit={data => controller.mutate("teams", teamSchema, data)} />
          </div>
        </>}
      </section>

      {state.courseId && <RubricSettings key={state.courseId} state={state} controller={controller} disabled={disabled} />}

      {team && <section className="setup-task" aria-labelledby="activate-title">
        <div className="setup-task-heading">
          <h2 id="activate-title" tabIndex={-1}>수집 상태와 활성화</h2>
          <p className="setup-status" role="status">
            <Badge tone={state.collection?.collectionStatus === "active" ? "success" : "neutral"}>
              {state.collection ? collectionLabels[state.collection.collectionStatus] : "수집 상태 미확인"}
            </Badge>
            {state.rubric?.selection ? " · 분석 역량 설정됨" : " · 분석 역량 미설정"}
          </p>
        </div>
        <dl className="setup-facts">
          <div><dt>공식 채널</dt><dd>{team.channelId}</dd></div>
          <div><dt>봇 참여</dt><dd>{state.membership ? state.membership.botInChannel ? "확인" : "미참여" : "미확인"}</dd></div>
          {state.membership && <>
            <div><dt>미매핑 계정</dt><dd>{state.membership.unmappedChannelMembers.length}명</dd></div>
            <div><dt>미참여 학생</dt><dd>{state.membership.members.filter(member => !member.inChannel).length}명</dd></div>
            <div><dt>멤버십 검증 시각</dt><dd>{state.membership.checkedAt}</dd></div>
          </>}
        </dl>
        {reasons.length > 0 && !state.busy && <div className="setup-reasons">
          <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
          <WorkspaceLink className="text-link" href={workspaceHref("participants", state)}>학생 동의 확인</WorkspaceLink>
        </div>}
        <div className="setup-actions">
          <Button disabled={disabled || reasons.length > 0 || state.collection?.collectionStatus === "active"}
            onClick={() => void controller.mutate(`teams/${team.id}/activate`, activateTeamResponseSchema, {}, "POST", "활성화 요청이 성공했습니다. 최신 수집 상태를 확인하세요.")}>수집 활성화 요청</Button>
          <Button variant="secondary" disabled={disabled || state.collection?.collectionStatus === "inactive" || state.collection?.collectionStatus === "paused"}
            onClick={() => void controller.mutate(`teams/${team.id}/deactivate`, collectionStatusResponseSchema, {}, "POST", "수집 중지를 요청했습니다.")}>수집 중지</Button>
        </div>
        <p>미동의·철회·새 참가자·정책 변경·봇 권한 상실은 운영자와 확인하세요. 동의 전 구간은 수집하거나 백필하지 않습니다.</p>
      </section>}

      <details className="setup-policy-notes">
        <summary>수집 범위와 데이터 처리 안내</summary>
        <p>성인 내부 파일럿의 동의된 공식 공개 채널만 수집합니다. DM·사적 채널은 제외합니다. 실제 표시명·동의된 프로젝트 이미지 원본은 Qwen/DeepInfra ZDR로 실행 중 전송되며, 원문·이미지를 서비스에 영구 복제하지 않습니다. 교수의 최종 검토를 유지하고 요약·리포트는 수업 종료 후 3개월에 삭제합니다.</p>
      </details>
    </>
  );
}

function Participants({ state, controller, disabled }: SetupProps) {
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const team = state.teams.find(item => item.id === state.teamId);
  return (
    <>
      <section className="setup-task" aria-labelledby="students-title">
        <h2 id="students-title">수업 학생 등록</h2>
        <SetupForm title="학생 등록" fields={[{ name: "displayName", label: "학생 표시명" }]} schema={createStudentSchema} disabled={disabled}
          submit={data => controller.mutate(`courses/${state.courseId}/students`, studentSchema, data)} />
      </section>
      <section className="setup-task" aria-labelledby="participants-title">
        <h2 id="participants-title" tabIndex={-1}>팀별 동의와 Slack 참여</h2>
        <p>교수가 학생 본인과 종이 서류를 확인한 뒤 증빙 참조를 기록하세요. 스캔 파일·학생 대화·개인정보를 참조에 넣지 마세요. 개인 QR은 학생 본인을 확인한 후 직접 전달하세요.</p>
        {!team && !state.busy && <p>수업에 공식 채널 팀을 먼저 등록하세요. <WorkspaceLink className="text-link" href={`${workspaceHref("setup", state)}#course-setup-title`}>팀 등록으로 이동</WorkspaceLink></p>}
        {team && !state.busy && !state.students.length && <p>등록된 학생이 없습니다.</p>}
        {team && state.students.map(student => {
          const member = state.members.find(item => item.studentId === student.id);
          const consent = state.consents.find(item => item.studentId === student.id);
          const rowId = `${team.id}-${student.id}`;
          return (
            <article className="setup-participant" key={rowId}>
              <div className="setup-participant-heading">
                <h3>{student.displayName}</h3>
                <div className="setup-participant-status">
                  <Badge tone={consent?.status === "granted" ? "success" : "neutral"}>{consent ? consentLabels[consent.status] : "미동의"}</Badge>
                  <Badge tone={consent?.studentConfirmedAt ? "success" : "neutral"}>{consent?.studentConfirmedAt ? "학생 재확인 기록 있음" : "학생 재확인 필요"}</Badge>
                </div>
              </div>
              <p>{member ? `Slack 매핑: ${member.slackUserId}` : "Slack 계정 미매핑"}</p>
              <details className="setup-participant-details" open={openRows[rowId] ?? state.students.length === 1} onToggle={event => {
                const { open } = event.currentTarget;
                setOpenRows(current => current[rowId] === open ? current : { ...current, [rowId]: open });
              }}>
                <summary>동의와 채널 참여 관리</summary>
                <div className="setup-participant-work">
                  <SetupForm title="오프라인 동의 확보 기록" fields={[{ name: "evidenceRef", label: `${student.displayName}의 동의서 증빙 참조` }]} schema={{ safeParse: data => setConsentSchema.safeParse({ ...(data as object), status: "granted", version: state.pilot?.consentVersion }) }} disabled={disabled || !state.pilot?.policyApproved}
                    submit={data => controller.mutate(`teams/${team.id}/consents/${student.id}`, consentSchema, data, "PUT")} />
                  <ConsentInvitation teamId={team.id} studentId={student.id} studentName={student.displayName}
                    disabled={disabled || consent?.status !== "granted" || consent?.version !== state.pilot?.consentVersion || !!consent?.studentConfirmedAt} />
                  <SetupForm title="Slack 계정 매핑" fields={[{ name: "slackUserId", label: `${student.displayName}의 Slack 사용자 ID` }]} schema={{ safeParse: data => setTeamMemberSchema.safeParse({ ...(data as object), workspaceId: state.connection?.workspace?.id }) }} disabled={disabled}
                    submit={data => controller.mutate(`teams/${team.id}/members/${student.id}`, teamMemberSchema, data, "PUT")} />
                  <Button variant="secondary" disabled={disabled || !member} onClick={() => void controller.mutate(`teams/${team.id}/invite`, inviteTeamResponseSchema, { studentId: student.id }, "POST", result => result.status === "manual_invite_required" ? "자동 초대가 불가능합니다. Slack 관리자가 해당 학생을 직접 초대하고 참여 상태를 다시 조회하세요." : result.status === "already_member" ? "이미 채널에 참여한 학생입니다." : "초대 요청이 성공했습니다. 실제 채널 참여 여부를 다시 확인하세요.")}>공식 채널 초대</Button>
                </div>
              </details>
            </article>
          );
        })}
        {team && <div className="setup-next">
          <p>학생 재확인과 Slack 계정 매핑·실제 채널 참여가 모두 확인되기 전에는 수집할 수 없습니다.</p>
          <WorkspaceLink className="text-link" href={`${workspaceHref("setup", state)}#activate-title`}>수집 상태 확인</WorkspaceLink>
        </div>}
      </section>
    </>
  );
}

export default function SetupWizard({ view, initialSelection, hash, onSignedOut, replaceSelection }: {
  view: SetupView;
  initialSelection: ReturnType<typeof setupLocation>;
  hash: string;
  onSignedOut: () => void;
  replaceSelection(href: string): void;
}) {
  const [controller] = useState(() => new SetupController(onSignedOut, fetch, initialSelection));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [now, setNow] = useState(Date.now());
  const visitedHash = useRef("");
  const { courseId, teamId } = state;
  const ownedCourse = state.courses.some(course => course.id === courseId);
  const waiting = Math.max(0, Math.ceil((state.retryAt - now) / 1000));
  const disabled = state.busy || waiting > 0;

  useEffect(() => {
    void controller.refresh();
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); controller.dispose(); };
  }, [controller]);
  useEffect(() => {
    replaceSelection(workspaceHref(view, { courseId, teamId, outcome: initialSelection.outcome }));
  }, [view, courseId, teamId, initialSelection.outcome, replaceSelection]);
  useEffect(() => {
    if (!hash || visitedHash.current === hash || view !== "setup" || state.busy) return;
    const target = document.getElementById(hash.slice(1));
    if (target?.matches(".setup-task h2")) {
      target.focus();
      target.scrollIntoView({ block: "start" });
      visitedHash.current = hash;
    }
  }, [hash, view, state.busy, teamId]);

  return (
    <div className="setup-view">
      <div className="setup-tools">
        <ScopeControls state={state} controller={controller} disabled={disabled} view={view} />
        {view !== "inquiries" && (
          <Button variant="secondary" disabled={disabled} onClick={() => void controller.refresh()}>
            {state.busy ? "서버 상태 확인 중…" : waiting ? `${waiting}초 후 다시 조회` : "최신 상태 다시 조회"}
          </Button>
        )}
      </div>
      <p className="setup-feedback" role="status">{state.busy ? "수업 정보를 확인하고 있습니다." : state.notice}</p>
      {view === "setup" && initialSelection.outcome && <p className="form-notice" role="status">{oauthMessages[initialSelection.outcome]}</p>}
      {state.error && <p role="alert" className="form-error">{state.error} 변경 요청 중 오류가 났다면 다시 조회해 저장 여부를 확인하세요.</p>}
      {view === "setup" && !disabled && !state.error && state.connection && <div className="setup-next-step">
        <span>이어서 할 일</span>
        <SetupNextStep state={state} />
      </div>}
      {view === "setup" && <CourseSettings state={state} controller={controller} disabled={disabled} now={now} />}
      {view === "participants" && ownedCourse && <Participants key={courseId} state={state} controller={controller} disabled={disabled} />}
      {view === "inquiries" && ownedCourse && <ProfessorInquiries key={courseId} courseId={courseId} />}
      {view !== "setup" && !ownedCourse && !state.busy && !state.error && (
        <section className="setup-task">
          <h2>수업을 먼저 등록해 주세요</h2>
          <p>등록된 수업에서 학생 동의와 문의를 관리할 수 있습니다.</p>
          <WorkspaceLink className="button primary" href={`${workspaceHref("setup")}#course-setup-title`}>수업 설정으로 이동</WorkspaceLink>
        </section>
      )}
      {view === "inquiries" && state.error && (
        <Button variant="secondary" disabled={disabled} onClick={() => void controller.refresh()}>
          {waiting ? `${waiting}초 후 다시 조회` : "수업 다시 조회"}
        </Button>
      )}
    </div>
  );
}
