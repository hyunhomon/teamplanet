import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type CSSProperties, type DragEvent, type SubmitEvent } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { Badge, Button, Input, TextField, TextareaField } from "./ui";
import {
  createTeamSchema, inviteTeamResponseSchema, activateTeamResponseSchema,
  collectionStatusResponseSchema, competencyLabels, competencyKeys, customCompetencySchema, MAX_SELECTED_COMPETENCIES, rubricSelectionSchema, courseRubricResponseSchema,
  type SlackUser, type Student, type Team,
} from "@teamplanet/contracts";
import {
  SetupController, workspaceHref, courseActivationReasons, oauthMessages, parseStudentRows, suggestSlackUser, slackUserName,
  normalizeName, defaultTeamName, channelIdFrom, readStudentCsv, studentLine, type TeamRow, type setupLocation, type Schema, type SetupState,
} from "../lib/setup";
import CourseRegistration from "./CourseRegistration";
import TeamMatching from "./TeamMatching";
import ConsentDocuments from "./ConsentDocuments";
import ProfessorInquiries from "./ProfessorInquiries";
import { WorkspaceLink } from "./WorkspaceLink";
import { SlackConnectionBadge } from "./SlackConnectionBadge";
import { CoursePeriod } from "./CoursePeriod";
import { CollectionBadge } from "./CollectionBadge";

type SetupView = "setup" | "students" | "participants" | "inquiries";
type SetupProps = { state: SetupState; controller: SetupController; disabled: boolean };
/** The section holding the next thing to do gets a purple outline. */
const taskClass = (current: boolean, extra = "") => ["setup-task", extra, current && "setup-task-current"].filter(Boolean).join(" ");
/** When the highlighted step moves on (not on first load), bring the new section into view and play its arrival animation. */
function useArrival(current: string) {
  const last = useRef("");
  const scroll = useRef(0);
  useEffect(() => {
    if (!current) return;
    const previous = last.current;
    last.current = current;
    if (!previous || previous === current) return;
    const section = document.querySelector<HTMLElement>(".setup-task-current");
    if (!section) return;
    const id = ++scroll.current;
    const motion = matchMedia("(prefers-reduced-motion: no-preference)").matches;
    void (async () => {
      // scrollIntoView returns a Promise where supported; elsewhere `await undefined` just plays the effect at once.
      await section.scrollIntoView({ behavior: motion ? "smooth" : "auto", block: "center" });
      if (id !== scroll.current || !motion) return;
      section.classList.remove("setup-task-arrive");
      void section.offsetWidth; // restart the animation if it is still running
      section.classList.add("setup-task-arrive");
      section.addEventListener("animationend", () => section.classList.remove("setup-task-arrive"), { once: true });
    })();
  }, [current]);
}
const competencyDescriptions = {
  clarity: "목표·요청·제약을 상대가 이해하도록 전달하는지 살펴봅니다.",
  information_sharing: "필요한 정보를 공유하고 다른 팀원의 협업을 돕는지 살펴봅니다.",
  feedback_alignment: "피드백을 이해하고 의견 차이를 조율하는지 살펴봅니다.",
  decision_execution: "논의를 결정과 후속 실행으로 연결하는지 살펴봅니다.",
};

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

function CourseCreateForm({ controller, disabled, onCreated, onCancel }: { controller: SetupController; disabled: boolean; onCreated?(): void; onCancel?(): void }) {
  const [name, setName] = useState("");
  return (
    <form className="setup-edit" aria-label="수업 만들기" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void controller.createCourse(name.trim()).then(() => {
        if (!controller.getSnapshot().error) { setName(""); onCreated?.(); }
      });
    }}>
      <fieldset disabled={disabled}>
        <TextField label="수업 이름" required maxLength={200} value={name} onChange={event => setName(event.target.value)} autoFocus />
        <div className="setup-actions">
          {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>취소</Button>}
          <Button type="submit">만들기</Button>
        </div>
      </fieldset>
    </form>
  );
}

function AddCourseButton({ controller, disabled, initialOpen }: { controller: SetupController; disabled: boolean; initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  return <>
    <Button disabled={disabled} onClick={() => setOpen(true)}>수업 추가</Button>
    <Dialog open={open} onClose={setOpen} className="setup-dialog">
      <DialogBackdrop className="setup-dialog-backdrop" />
      <div className="setup-dialog-position">
        <DialogPanel className="setup-dialog-panel">
          <DialogTitle as="h2">수업 추가</DialogTitle>
          <CourseCreateForm controller={controller} disabled={disabled} onCreated={() => setOpen(false)} onCancel={() => setOpen(false)} />
        </DialogPanel>
      </div>
    </Dialog>
  </>;
}

function ScopeControls({ state, controller, disabled, view, newCourse }: SetupProps & { view: SetupView; newCourse: boolean }) {
  return (
    <div className="setup-course-pick workspace-tools-field">
      <label className="setup-choice">
        수업
        <span className="workspace-select">
          <select disabled={disabled || !state.courses.length} value={state.courseId} onChange={event => void controller.select(event.target.value)}>
            <option value="">수업 선택</option>
            {state.courses.map(course => <option key={course.id} value={course.id}>{course.name}</option>)}
          </select>
        </span>
      </label>
      {view === "setup" && state.courses.length > 0 && <AddCourseButton controller={controller} disabled={disabled} initialOpen={newCourse} />}
    </div>
  );
}

type CustomDraft = { key: string; label: string };
const savedCustom = (state: SetupState): CustomDraft[] => state.rubric?.selection?.customCompetencies ?? [];
const savedFixed = (state: SetupState) => (state.rubric?.selection?.selectedCompetencies ?? []).filter(key => !key.startsWith("custom_"));

/** #105: "+ 역량 만들기" turns into one row: the name, 취소 and 추가 (Enter adds, Esc cancels). */
function CustomCompetencyForm({ onAdd, onCancel }: { onAdd(item: CustomDraft): void; onCancel(): void }) {
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  function add() {
    const parsed = customCompetencySchema.safeParse({ key: `custom_${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`, label });
    if (!parsed.success) { setError("역량 이름을 적어 주세요."); return; }
    onAdd(parsed.data);
  }
  return <div className="custom-competency-form" role="group" aria-label="새 역량">
    <input value={label} maxLength={30} autoFocus aria-label="역량 이름" placeholder="역량 이름"
      onChange={event => { setLabel(event.target.value); setError(""); }}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(); } else if (event.key === "Escape") onCancel(); }} />
    <Button variant="ghost" onClick={onCancel}>취소</Button><Button variant="secondary" onClick={add}>추가</Button>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}

function RubricSettings({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  const [selected, setSelected] = useState<string[]>(() => savedFixed(state));
  const [custom, setCustom] = useState<CustomDraft[]>(() => savedCustom(state));
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    setSelected(savedFixed(state));
    setCustom(savedCustom(state));
    setAdding(false);
  }, [state.rubric]);

  const full = selected.length + custom.length >= MAX_SELECTED_COMPETENCIES;

  function save() {
    const parsed = rubricSelectionSchema.safeParse({ rubricVersion: "communication-v1",
      selectedCompetencies: [...competencyKeys.filter(key => selected.includes(key)), ...custom.map(item => item.key)],
      ...(custom.length ? { customCompetencies: custom } : {}) });
    if (!parsed.success) {
      setMessage("역량을 1개 이상 선택하거나 만드세요.");
      return;
    }
    setMessage("");
    void controller.mutate(`courses/${state.courseId}/rubric`, courseRubricResponseSchema, parsed.data, "PUT", "분석 역량을 저장했습니다.");
  }

  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="rubric-title">
      <h2 id="rubric-title" tabIndex={-1}>분석 역량</h2>
      <fieldset className="setup-rubric" disabled={disabled}>
        <legend>분석에 사용할 역량</legend>
        {competencyKeys.map(key => (
          <label className="setup-check" key={key}>
            <input type="checkbox" checked={selected.includes(key)} disabled={full && !selected.includes(key)} onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
            <span><strong>{competencyLabels[key]}</strong><span>{competencyDescriptions[key]}</span></span>
          </label>
        ))}
        {custom.map(item => (
          <div className="setup-check custom-competency" key={item.key}>
            <span><strong>{item.label}</strong><span>직접 만든 역량</span></span>
            <button type="button" className="custom-competency-remove" aria-label={`${item.label} 지우기`}
              onClick={() => setCustom(current => current.filter(other => other.key !== item.key))}>×</button>
          </div>
        ))}
        {adding
          ? <CustomCompetencyForm onCancel={() => setAdding(false)} onAdd={item => { setCustom(current => [...current, item]); setAdding(false); }} />
          : full ? <p className="custom-competency-full">역량은 모두 합쳐 {MAX_SELECTED_COMPETENCIES}개까지 고를 수 있어요. 새로 만들려면 하나를 빼 주세요.</p>
          : <button type="button" className="custom-competency-add" onClick={() => setAdding(true)}>
              <span aria-hidden="true">+</span><span><strong>역량 만들기</strong><span>원하는 역량을 직접 정의해 분석에 넣어요</span></span>
            </button>}
      </fieldset>
      <div className="setup-actions"><Button disabled={disabled} onClick={save}>저장</Button></div>
      <p className="setup-feedback" role="status">{message}</p>
    </section>
  );
}

/** A team row: the whole row opens its member list; in delete mode it becomes a checkbox. */
function TeamSettings({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  const connected = state.connection?.status === "connected";
  const [rows, setRows] = useState<TeamRow[]>([{ name: "", channel: "" }]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [deleteId, setDeleteId] = useState("");
  const selected = state.teams.find(team => team.id === selectedId) ?? state.teams[0];
  const names = state.teams.map(team => team.name);
  const students = new Map(state.students.map(student => [student.id, student]));
  const members = state.courseMembers.filter(member => member.teamId === selected?.id);
  const canDelete = selected?.collectionStatus === "inactive" && members.length === 0;
  const planned = rows.map((row, index) => ({
    name: row.name.trim() || defaultTeamName(names, index),
    ...(row.channel.trim() ? { channelId: channelIdFrom(row.channel) } : {}),
  }));

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = planned.find(team => !createTeamSchema.safeParse({ ...team, courseId: state.courseId, workspaceId: state.connection?.workspace?.id }).success);
    if (invalid) { setError(`${invalid.name}의 이름이나 Slack 채널 ID를 확인해 주세요.`); return; }
    setError("");
    void controller.registerTeams(planned).then(() => {
      const latest = controller.getSnapshot();
      if (!latest.error) { setOpen(false); return; }
      const added = latest.teams.filter(team => !names.includes(team.name));
      const remaining = planned.filter(row => !added.some(team => team.name === row.name));
      if (remaining.length) setRows(remaining.map(row => ({ name: row.name, channel: "channelId" in row ? row.channelId ?? "" : "" })));
      else setOpen(false);
    });
  }

  return <section className={taskClass(current)} aria-labelledby="team-setup-title">
    <div className="qa-heading">
      <h2 id="team-setup-title" tabIndex={-1}>팀 <span className="setup-count">{state.teams.length}</span></h2>
      <Button disabled={!connected || disabled} onClick={() => { setRows([{ name: "", channel: "" }]); setError(""); setOpen(true); }}>팀 추가</Button>
    </div>
    {!connected && <p>팀을 등록하려면 먼저 Slack을 연결하세요.</p>}
    {/* The detail pane keeps the height of the largest team, so switching teams never moves the page. */}
    {selected ? <div className="qa-split team-split" style={{ "--team-rows": Math.max(1, ...state.teams.map(team => state.courseMembers.filter(member => member.teamId === team.id).length)) } as CSSProperties}>
      <ul className="qa-list qa-frame" aria-label="팀 목록">
        {state.teams.map(team => <li key={team.id}>
          <button type="button" className="qa-list-button" aria-pressed={team.id === selected.id} onClick={() => setSelectedId(team.id)}>
            <span className="setup-team-dot" style={teamColor(state, team.id)} aria-hidden="true" />
            <strong>{team.name}</strong><span className="qa-end">{state.courseMembers.filter(member => member.teamId === team.id).length}명</span>
          </button>
        </li>)}
      </ul>
      <div className="qa-frame qa-pane team-pane">
        <div className="qa-heading">
          <h3>{selected.name} <CollectionBadge status={selected.collectionStatus} /></h3>
          <Button variant="secondary" disabled={disabled} onClick={() => setDeleteId(selected.id)}>팀 삭제</Button>
        </div>
        <h3>팀원 {members.length}명</h3>
        {members.length > 0 ? <ul className="qa-list team-members">{members.map(member => <li key={member.studentId} className="qa-item">
          <strong>{students.get(member.studentId)?.displayName ?? "이름 확인 필요"}</strong>
          {!member.slackUserId && <Badge tone="warning">Slack 미연결</Badge>}
          <label className="qa-end"><span className="sr-only">{students.get(member.studentId)?.displayName} 팀 이동</span>
            <select value={selected.id} disabled={disabled} onChange={event => void controller.assignStudents([{ studentId: member.studentId, from: selected.id, to: event.target.value || undefined }])}>
              <option value="">미배치로 이동</option>
              {state.teams.map(team => <option key={team.id} value={team.id}>{team.id === selected.id ? "다른 팀으로 이동" : team.name}</option>)}
            </select>
          </label>
        </li>)}</ul> : <p className="team-members">배치된 학생이 없습니다.</p>}
      </div>
    </div> : <p>아직 등록된 팀이 없습니다.</p>}
    <Dialog open={!!selected && deleteId === selected.id} onClose={() => { if (!state.busy) setDeleteId(""); }} className="setup-dialog">
      <DialogBackdrop className="setup-dialog-backdrop" />
      <div className="setup-dialog-position"><DialogPanel className="setup-dialog-panel qa-stack">
        <DialogTitle as="h2">{selected?.name} 삭제</DialogTitle>
        <p>{members.length > 0 ? "팀원을 다른 팀이나 미배치로 이동한 뒤 삭제할 수 있습니다."
          : !canDelete ? "수집을 시작한 기록이 있는 팀은 삭제할 수 없습니다."
          : "기록이 없는 빈 팀을 수업에서 삭제합니다. Slack 채널은 유지됩니다."}</p>
        {canDelete && state.error && <p className="form-error" role="alert">{state.error}</p>}
        <div className="setup-actions">
          <Button variant="secondary" disabled={state.busy} onClick={() => setDeleteId("")}>{canDelete ? "취소" : "닫기"}</Button>
          {canDelete && selected && <Button variant="danger" disabled={disabled} onClick={() => void controller.deleteTeams([selected.id]).then(() => {
            if (!controller.getSnapshot().error) setDeleteId("");
          })}>팀 삭제 확인</Button>}
        </div>
      </DialogPanel></div>
    </Dialog>
    <Dialog open={open} onClose={() => { if (!state.busy) setOpen(false); }} className="setup-dialog">
      <DialogBackdrop className="setup-dialog-backdrop" />
      <div className="setup-dialog-position"><DialogPanel className="setup-dialog-panel">
        <DialogTitle as="h2">팀 추가</DialogTitle>
        <form className="setup-edit" onSubmit={submit} aria-label="팀 추가">
          <fieldset disabled={disabled}>
            <div className="qa-heading">
              <strong>팀 개수</strong>
              <div className="qa-inline">
                <Button variant="secondary" aria-label="팀 개수 줄이기" disabled={rows.length <= 1} onClick={() => setRows(rows.slice(0, -1))}>−</Button>
                <output aria-live="polite">{rows.length}</output>
                <Button variant="secondary" aria-label="팀 개수 늘리기" disabled={rows.length >= 30} onClick={() => setRows([...rows, { name: "", channel: "" }])}>+</Button>
              </div>
            </div>
            <p className="qa-summary">{planned.map(team => team.name).join(" · ")}</p>
            <details className="qa-disclosure">
              <summary>팀 이름 또는 기존 Slack 채널 지정</summary>
              <div className="qa-pane qa-stack">{rows.map((row, index) => <div className="setup-team-input" key={index}>
                <TextField label={`팀 ${index + 1} 이름`} maxLength={200} placeholder={defaultTeamName(names, index)} value={row.name}
                  onChange={event => setRows(current => current.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
                <TextField label={`팀 ${index + 1} 기존 Slack 채널(선택)`} placeholder="비우면 새 채널을 만듭니다" value={row.channel}
                  onChange={event => setRows(current => current.map((item, i) => i === index ? { ...item, channel: event.target.value } : item))} />
              </div>)}</div>
            </details>
            {(error || state.error) && <p className="form-error" role="alert">{error || state.error}</p>}
            <div className="setup-actions">
              <Button variant="secondary" onClick={() => setOpen(false)}>취소</Button>
              <Button type="submit">{rows.length}팀 만들기</Button>
            </div>
          </fieldset>
        </form>
      </DialogPanel></div>
    </Dialog>
  </section>;
}

/** Students of the course: add them (a toggle, open while the course has none), then place them into teams. */
function StudentSettings({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  const [deleting, setDeleting] = useState(false);
  useEffect(() => { if (!state.students.length) setDeleting(false); }, [state.students.length]);
  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="students-title">
      <div className="setup-task-heading">
        <h2 id="students-title" tabIndex={-1}>학생 <span className="setup-count">{state.students.length}명</span></h2>
        {state.students.length > 0 && <div className="setup-task-tools">
          <Button variant="secondary" className={deleting ? "setup-delete-mode" : undefined} aria-pressed={deleting}
            onClick={() => setDeleting(value => !value)}>{deleting ? "삭제 완료" : "학생 삭제"}</Button>
        </div>}
      </div>
      {!deleting && <div className="student-registration-options">
        <CourseRegistration courseId={state.courseId} disabled={disabled} onConfirmed={() => void controller.refresh()} />
        <StudentImport state={state} controller={controller} disabled={disabled} />
      </div>}
      {!deleting && state.teams.length > 0 && state.students.length > 0 && <TeamMatching courseId={state.courseId}
        teams={state.teams} students={state.students} disabled={disabled} onApproved={() => void controller.refresh()} />}
      {state.students.length > 0 && <StudentPlacement state={state} controller={controller} disabled={disabled} deleting={deleting} />}
    </section>
  );
}

function CourseSettings({ state, controller, disabled }: SetupProps) {
  const connected = state.connection?.status === "connected";
  const steps = [
    { key: "slack", label: "Slack 연결", target: "slack-setup-title", done: connected && !state.connection?.missingScopes.length },
    { key: "period", label: "프로젝트 기간 설정", target: "course-setup-title", done: !!state.pilot?.policyApproved && !!state.pilot.startsAt && !!state.pilot.endsAt },
    { key: "teams", label: "팀 추가", target: "team-setup-title", done: state.teams.length > 0 },
    { key: "rubric", label: "분석 역량 선택", target: "rubric-title", done: !!state.rubric?.selection },
  ];
  const configured = steps.filter(step => step.key !== "teams").every(step => step.done) && !state.connection?.missingScopes.length;
  const [showSettings, setShowSettings] = useState(false);
  const settingsOpen = !configured || showSettings;
  const next = steps.find(step => !step.done);
  const current = next?.key ?? "";
  useArrival(current);

  return (
    <>
      {state.courseId && state.connection && <section className="setup-task qa-heading qa-next-task" aria-labelledby="course-next-heading">
        <div>
          <h2 id="course-next-heading">{next ? `다음 단계 · ${next.label}` : "다음 단계 · 학생 관리"}</h2>
          <p>{steps.filter(step => step.done).length}/{steps.length}개 수업 준비 완료</p>
        </div>
        {next ? <Button onClick={() => {
          const heading = document.getElementById(next.target);
          heading?.focus({ preventScroll: true });
          heading?.scrollIntoView({ block: "start" });
        }}>{next.label}로 이동</Button>
          : <WorkspaceLink className="button primary" href={workspaceHref("students", { courseId: state.courseId })}>학생 관리로 이동</WorkspaceLink>}
      </section>}
      {configured && <div className="setup-task qa-heading qa-course-summary">
        <div className="qa-inline"><span>✓ Slack 연결</span><span>✓ 프로젝트 기간</span><span>✓ 분석 역량 {state.rubric?.selection?.selectedCompetencies.length}개</span></div>
        <Button variant="secondary" aria-expanded={settingsOpen} aria-controls="course-settings" onClick={() => setShowSettings(value => !value)}>{settingsOpen ? "설정 접기" : "설정 보기"}</Button>
      </div>}
      <div id="course-settings" hidden={!settingsOpen}>
      <section className={taskClass(current === "slack", "setup-slack")} aria-current={current === "slack" ? "step" : undefined} aria-labelledby="slack-setup-title">
        <div className="setup-slack-row">
          <div className="setup-slack-heading">
            <h2 id="slack-setup-title" tabIndex={-1}>Slack 연결</h2>
            {state.connection && <SlackConnectionBadge status={state.connection.status} />}
          </div>
          {state.connection && (connected && !state.connection.missingScopes.length
            ? <a className="button secondary" href="/v1/slack/install" target="_blank" rel="noopener">다시 연결</a>
            : <a className="button primary" href="/v1/slack/install" target="_blank" rel="noopener">Slack 연결하기</a>)}
        </div>
        {!!state.connection?.missingScopes.length && <p className="form-error">필요한 권한: {state.connection.missingScopes.join(", ")}</p>}
      </section>

      {state.courseId && <>
        <section className={taskClass(current === "period")} aria-current={current === "period" ? "step" : undefined} aria-labelledby="course-setup-title">
          <h2 id="course-setup-title" tabIndex={-1}>프로젝트 기간</h2>
          <CoursePeriod key={state.courseId} courseId={state.courseId} pilot={state.pilot} controller={controller} disabled={disabled} />
        </section>
        <RubricSettings key={`rubric-${state.courseId}`} state={state} controller={controller} disabled={disabled} current={current === "rubric"} />
      </>}
      </div>
      {state.courseId && <>
        <TeamSettings key={state.courseId} state={state} controller={controller} disabled={disabled} current={current === "teams"} />

      </>}

      {state.courseId && <CourseDelete state={state} controller={controller} disabled={disabled} />}
      <details className="setup-task setup-policy-notes setup-data-policy">
        <summary>수집 범위와 데이터 처리 안내</summary>
        <p>성인 내부 파일럿의 동의된 공식 공개 채널만 수집합니다. DM·사적 채널은 제외합니다. 실제 표시명·동의된 프로젝트 이미지 원본은 OpenRouter를 거쳐 Claude Haiku(Google Vertex, ZDR)로 실행 중 전송되며, 원문·이미지를 서비스에 영구 복제하지 않습니다. 교수의 최종 검토를 유지하고 요약·리포트는 수업 종료 후 3개월에 삭제합니다.</p>
      </details>
    </>
  );
}

/** #100: a course made by mistake can be deleted while it has no students or teams; the server checks the rest. */
function CourseDelete({ state, controller, disabled }: SetupProps) {
  const [open, setOpen] = useState(false);
  const course = state.courses.find(item => item.id === state.courseId);
  if (!course) return null;
  const blocked = state.students.length > 0 || state.teams.length > 0;
  return <section className="setup-task qa-heading" aria-labelledby="course-delete-title">
    <h2 id="course-delete-title">수업 삭제</h2>
    <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>수업 삭제</Button>
    <Dialog open={open} onClose={() => { if (!state.busy) setOpen(false); }} className="setup-dialog">
      <DialogBackdrop className="setup-dialog-backdrop" />
      <div className="setup-dialog-position"><DialogPanel className="setup-dialog-panel qa-stack">
        <DialogTitle as="h2">{course.name} 삭제</DialogTitle>
        <p>{blocked ? "학생이나 팀이 있는 수업은 삭제할 수 없습니다." : "기간·분석 역량·문의 기한 설정도 함께 삭제합니다."}</p>
        {!blocked && state.error && <p className="form-error" role="alert">{state.error}</p>}
        <div className="setup-actions">
          <Button variant="secondary" disabled={state.busy} onClick={() => setOpen(false)}>{blocked ? "닫기" : "취소"}</Button>
          {!blocked && <Button variant="danger" disabled={disabled} onClick={() => void controller.deleteCourse(course).then(() => {
            if (!controller.getSnapshot().error) setOpen(false);
          })}>수업 삭제 확인</Button>}
        </div>
      </DialogPanel></div>
    </Dialog>
  </section>;
}

/** #96: roster, QR registration, matching, placement and Slack accounts: the student work of the first weeks. */
function StudentManagement({ state, controller, disabled }: SetupProps) {
  const unplaced = state.students.length - state.courseMembers.length;
  const unlinked = state.courseMembers.filter(member => !member.slackUserId).length;
  const ready = state.students.length > 0 && unplaced === 0 && unlinked === 0;
  return <>
    {(unplaced > 0 || unlinked > 0) && <section className="setup-task qa-todo" aria-labelledby="student-todo-title">
      <h2 id="student-todo-title">처리할 일</h2>
      <SlackLinks state={state} controller={controller} disabled={disabled} />
      {unplaced > 0 && <details className="qa-disclosure" open>
        <summary>팀 미배치 <Badge tone="warning">{unplaced}명</Badge></summary>
        <div className="qa-pane qa-stack">
          <p>{state.students.filter(student => !state.courseMembers.some(member => member.studentId === student.id)).map(student => student.displayName).join(" · ")}</p>
          <a className="text-link" href="#student-team-board">팀 배치로 이동</a>
        </div>
      </details>}
    </section>}
    <StudentSettings state={state} controller={controller} disabled={disabled} current={false} />
    {ready && <a className="text-link" href="#student-consent-section" onClick={() => {
      const section = document.querySelector<HTMLDetailsElement>("#student-consent-section");
      if (section) section.open = true;
    }}>학생 동의로 이동</a>}
  </>;
}

async function readCsv(file: File) {
  const bytes = await file.arrayBuffer();
  // Excel on Korean Windows saves CSV as CP949 unless "CSV UTF-8" is chosen.
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("euc-kr").decode(bytes); }
}

function StudentImport({ state, controller, disabled }: SetupProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState("");
  const [manual, setManual] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  async function load(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget, file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const result = readStudentCsv(await readCsv(file), state.teams.map(team => team.name));
    if (result.error) { setError(result.error); setLoaded(""); return; }
    setError("");
    setText(current => [current.trim(), ...result.rows.map(studentLine)].filter(Boolean).join("\n"));
    setLoaded(`${file.name}에서 ${result.rows.length}명을 읽었습니다${result.nameColumn ? ` ('${result.nameColumn}' 열)` : ""}. 확인한 뒤 등록을 누르세요.`);
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { rows, invalidLines } = parseStudentRows(text);
    if (invalidLines.length) { setError(`${invalidLines.join(", ")}번째 줄의 이름을 확인해 주세요. 이름은 200자 이하여야 합니다.`); return; }
    if (!rows.length) { setError("추가할 학생 이름을 입력해 주세요."); return; }
    const unknown = [...new Set(rows.flatMap(row => row.team && !state.teams.some(t => normalizeName(t.name) === normalizeName(row.team!)) ? [row.team] : []))];
    if (unknown.length) { setError(`없는 팀 이름입니다: ${unknown.join(", ")}. 위에서 팀을 먼저 등록하세요.`); return; }
    setError("");
    void controller.importStudents(rows).then(() => { if (!controller.getSnapshot().error) { setText(""); setLoaded(""); } });
  }
  return (
    <div className="student-import">
      <input ref={picker} type="file" accept=".csv,text/csv" hidden onChange={event => void load(event).catch(() => setError("CSV를 읽지 못했습니다."))} />
      <div className="qa-inline">
        <Button variant="secondary" disabled={disabled} onClick={() => picker.current?.click()}>CSV 불러오기</Button>
        <Button variant="secondary" aria-expanded={manual || !!loaded} aria-controls="student-manual-input"
          onClick={() => { setManual(value => !value); if (loaded) setLoaded(""); }}>이름 직접 입력</Button>
      </div>
      <form id="student-manual-input" hidden={!manual && !loaded} className="setup-edit" onSubmit={submit} aria-label="학생 추가">
        <fieldset disabled={disabled}>
          <TextareaField label="학생 이름" rows={2} value={text} onChange={event => setText(event.target.value)} placeholder={"홍길동\n김하늘, 2팀"} />
          {loaded && <p className="form-notice" role="status">{loaded}</p>}
          <div className="setup-actions"><Button type="submit">추가</Button></div>
        </fieldset>
      </form>
      {error && <p role="alert" className="form-error">{error}</p>}
    </div>
  );
}

/** One color per team, by its order in the course, so a team's students stand out everywhere on the page. */
const teamPalette = ["#7c5cff", "#2f80ed", "#12a594", "#e0559b", "#f08c2e", "#3aa757", "#d9a400", "#e5484d", "#0ea5c6", "#a855f7"];
const teamColor = (state: SetupState, teamId: string) => {
  const index = state.teams.findIndex(team => team.id === teamId);
  return index < 0 ? undefined : { "--team": teamPalette[index % teamPalette.length] } as CSSProperties;
};

/**
 * Every student at once: choose a team, then click names (or drag a name onto a team), then save. With a team chosen,
 * a student without a team joins it, a student of another team moves to it, and the team's own student leaves it.
 * No Slack account is needed here; that is linked in its own section.
 */
const OUT = "out";
function StudentPlacement({ state, controller, disabled, deleting }: SetupProps & { deleting: boolean }) {
  const [active, setActive] = useState("");
  const [query, setQuery] = useState("");
  const [deleteStudent, setDeleteStudent] = useState<Student | null>(null);
  // studentId -> target team id, or OUT to take the student out of its team.
  const [pending, setPending] = useState<Record<string, string>>({});
  const placedIn = new Map(state.courseMembers.map(member => [member.studentId, member.teamId]));
  const teamName = (teamId: string) => state.teams.find(team => team.id === teamId)?.name ?? "";
  const queued = state.students.filter(student => pending[student.id]);
  // Clicking with `teamId` chosen: its own student leaves (or stays, if already leaving), any other joins it (or not).
  const place = (studentId: string, teamId: string, toggle = true) => {
    const placed = placedIn.get(studentId);
    if (!placed && teamId === OUT) { setPending(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== studentId))); return; }
    setPending(current => {
      const next = { ...current }, queued = next[studentId];
      if (placed === teamId) { if (queued || !toggle) delete next[studentId]; else next[studentId] = OUT; }
      else if (toggle && queued === teamId) delete next[studentId];
      else next[studentId] = teamId;
      return next;
    });
  };
  const cancel = (studentId: string) => setPending(current => { const next = { ...current }; delete next[studentId]; return next; });
  const save = () => void controller.assignStudents(queued.map(student => ({
    studentId: student.id, from: placedIn.get(student.id), to: pending[student.id] === OUT ? undefined : pending[student.id],
  }))).then(() => { if (!controller.getSnapshot().error) setPending({}); });
  const drop = (target: string) => (event: DragEvent) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain");
    if (!disabled && !deleting && state.students.some(student => student.id === id)) place(id, target, false);
  };

  const missingSlack = new Set(state.courseMembers.filter(member => !member.slackUserId).map(member => member.studentId));
  const visible = state.students.filter(student => normalizeName(`${student.displayName} ${student.studentNumber ?? ""}`).includes(normalizeName(query)));

  return (
    <div className="setup-placement" id="student-team-board" data-mode={deleting ? "delete" : undefined}>
      <Dialog open={deleting && !!deleteStudent} onClose={() => { if (!state.busy) setDeleteStudent(null); }} className="setup-dialog">
        <DialogBackdrop className="setup-dialog-backdrop" />
        <div className="setup-dialog-position"><DialogPanel className="setup-dialog-panel qa-stack">
          <DialogTitle as="h2">{deleteStudent?.displayName} 학생 삭제</DialogTitle>
          <p>동의·문의·분석 기록이 없는 학생만 삭제할 수 있습니다.</p>
          {state.error && <p className="form-error" role="alert">{state.error}</p>}
          <div className="setup-actions">
            <Button variant="secondary" disabled={state.busy} onClick={() => setDeleteStudent(null)}>취소</Button>
            <Button variant="danger" disabled={disabled || !deleteStudent} onClick={() => {
              if (!deleteStudent) return;
              void controller.deleteStudent(deleteStudent).then(() => {
                if (!controller.getSnapshot().error) { cancel(deleteStudent.id); setDeleteStudent(null); }
              });
            }}>학생 삭제 확인</Button>
          </div>
        </DialogPanel></div>
      </Dialog>
      <div className="qa-heading">
        <h3>{deleting ? "삭제할 학생" : "팀 배치"}</h3>
        <Input aria-label="이름 또는 학번 검색" placeholder="이름 또는 학번 검색" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      {!deleting && (state.teams.length ? <div className="setup-assign-bar" role="group" aria-label="배치할 팀">
        {[...state.teams, { id: OUT, name: "미배치" }].map(team => {
          const count = state.students.filter(student => (pending[student.id] ?? placedIn.get(student.id) ?? OUT) === team.id).length;
          return <button key={team.id} type="button" className="setup-team-button" style={teamColor(state, team.id)} aria-pressed={active === team.id} disabled={disabled}
            aria-label={`${team.name}, 학생 ${count}명`} data-free={team.id === OUT}
            onClick={() => setActive(current => current === team.id ? "" : team.id)}
            onDragOver={event => event.preventDefault()} onDrop={drop(team.id)}>
            <span className="setup-team-button-name">{team.name}</span>
            <span className="setup-team-button-count" aria-hidden="true">{count}명</span>
          </button>;
        })}
      </div> : <p>팀을 등록하면 학생을 팀에 배치할 수 있습니다.</p>)}
      {!visible.length && <p className="setup-empty">조건에 맞는 학생이 없습니다.</p>}
      <ul className="setup-student-grid" aria-label={deleting ? "삭제할 학생" : "학생 목록"}>
        {visible.map(student => {
          const placed = placedIn.get(student.id), target = pending[student.id];
          const team = target === OUT ? undefined : target ?? placed;
          // One team name only: the target of a pending move, else the current team (struck through when leaving).
          const shown = target && target !== OUT ? teamName(target) : placed ? teamName(placed) : "";
          const spoken = target === OUT ? `${teamName(placed!)}에서 빼기` : target && placed ? `${teamName(placed)}에서 ${shown}(으)로` : shown;
          if (deleting) return <li key={student.id}>
            <button type="button" className="setup-student-chip" data-state="delete" aria-label={`${student.displayName} 삭제`} disabled={disabled}
              onClick={() => setDeleteStudent(student)}>
              {student.displayName}<span aria-hidden="true">✕</span>
            </button>
          </li>;
          return <li key={student.id}>
            <button type="button" className="setup-student-chip" style={team ? teamColor(state, team) : undefined}
              data-state={target === OUT ? "out" : target ? "pending" : placed ? "placed" : "free"} aria-pressed={!!target}
              aria-label={spoken ? `${student.displayName} (${spoken})` : student.displayName} disabled={disabled} draggable={!disabled}
              onDragStart={event => event.dataTransfer.setData("text/plain", student.id)}
              onClick={() => active ? place(student.id, active) : target && cancel(student.id)}>
              {student.displayName}{shown && <span>{shown}</span>}
              {!target && missingSlack.has(student.id) && <Badge tone="warning">Slack 미연결</Badge>}
            </button>
          </li>;
        })}
      </ul>
      {!deleting && <div className="setup-actions">
        {queued.length > 0 && <Button variant="secondary" disabled={disabled} onClick={() => setPending({})}>취소</Button>}
        <Button disabled={disabled || !queued.length} onClick={save}>저장{queued.length ? ` (${queued.length}명)` : ""}</Button>
      </div>}
    </div>
  );
}

/**
 * Placed students without a Slack account. A suggestion (Slack ID, name, nickname or a name containing the student's)
 * is filled in with its reason, but nothing is saved until 연결. Needed before channel invites.
 */
function SlackLinks({ state, controller, disabled }: SetupProps) {
  const [accounts, setAccounts] = useState<Record<string, string>>({});
  const unlinked = state.students.filter(student => state.courseMembers.some(member => member.studentId === student.id && !member.slackUserId));
  const taken = new Set(state.courseMembers.flatMap(member => member.slackUserId ? [member.slackUserId] : []));
  const free = (state.slackUsers ?? []).filter(user => !taken.has(user.id));
  const candidates = new Map(unlinked.map(student => [student.id, suggestSlackUser(student.displayName, free)]));
  const suggestions = new Map<string, number>();
  for (const candidate of candidates.values()) {
    if (candidate) suggestions.set(candidate.user.id, (suggestions.get(candidate.user.id) ?? 0) + 1);
  }
  const manual = new Set(Object.values(accounts).filter(Boolean));
  const suggestion = (student: Student) => {
    const candidate = candidates.get(student.id);
    return candidate && suggestions.get(candidate.user.id) === 1 && !manual.has(candidate.user.id) ? candidate : undefined;
  };
  const accountOf = (student: Student) => accounts[student.id] ?? suggestion(student)?.user.id ?? "";
  const chosen = new Set(unlinked.map(accountOf).filter(Boolean));
  const ready = unlinked.filter(student => accountOf(student));
  if (!unlinked.length) return null;
  return (
    <div id="slack-links-title" tabIndex={-1} role="region" aria-label="Slack 계정 연결">
      <details className="qa-disclosure qa-warning" open>
        <summary>Slack 계정 연결 <Badge tone="warning">{unlinked.length}명</Badge></summary>
        <div className="qa-pane">
        {state.connection?.status !== "connected" ? <p><WorkspaceLink className="text-link" href={workspaceHref("setup", state)}>수업에서 Slack 먼저 연결하기</WorkspaceLink></p> : <>
        <div className="setup-accounts">
          {unlinked.map(student => state.slackUsers ? <label key={student.id} className="setup-choice"><span>{student.displayName} <small>{state.teams.find(team => team.id === state.courseMembers.find(member => member.studentId === student.id)?.teamId)?.name}</small></span>
            <select aria-label={`${student.displayName}의 Slack 계정`} value={accountOf(student)} disabled={disabled}
              onChange={event => setAccounts(current => ({ ...current, [student.id]: event.target.value }))}>
              <option value="">계정 선택</option>
              {[...free].sort((a, b) => slackUserName(a).localeCompare(slackUserName(b), "ko"))
                .filter(user => user.id === accountOf(student) || !chosen.has(user.id))
                .map((user: SlackUser) => <option key={user.id} value={user.id}>{slackUserName(user)}{user.displayName && user.realName && user.displayName !== user.realName ? ` (${user.displayName})` : ""}</option>)}
            </select>
            {accounts[student.id] === undefined && suggestion(student) && <small className="setup-suggest">추천</small>}
          </label> : <TextField key={student.id} label={`${student.displayName}의 Slack 사용자 ID`} value={accounts[student.id] ?? ""}
            onChange={event => setAccounts(current => ({ ...current, [student.id]: event.target.value.trim() }))} hint="Slack 목록을 불러오지 못했습니다. 프로필의 멤버 ID(U로 시작)를 넣으세요." />)}
        </div>
        <div className="setup-actions">
          <Button disabled={disabled || !ready.length} onClick={() => void controller.linkSlack(ready.map(student => ({ studentId: student.id, slackUserId: accountOf(student) })))
            .then(() => { if (!controller.getSnapshot().error) setAccounts({}); })}>연결{ready.length ? ` (${ready.length}명)` : ""}</Button>
        </div>
        </>}
        </div>
      </details>
    </div>
  );
}

const hasPaper = (state: SetupState, studentId: string) => {
  const consent = state.courseConsents.find(item => item.studentId === studentId);
  return consent?.status === "granted" && consent.version === state.pilot?.consentVersion;
};

const consentStages = [
  ["paper", "PDF 미등록"],
  ["invite", "채널 참여 대기"],
  ["complete", "완료"],
] as const;

function ConsentList({ state, controller, disabled }: SetupProps) {
  const [stage, setStage] = useState<typeof consentStages[number][0] | null>(null);
  const [teamFilter, setTeamFilter] = useState("");
  const [page, setPage] = useState(0);
  const [documents, showDocuments] = useState(false);
  const members = new Map(state.courseMembers.map(member => [member.studentId, member]));
  const channelStudents = new Set(state.courseMemberships.flatMap(team =>
    team.members.filter(member => member.inChannel).map(member => `${team.teamId}:${member.studentId}`)));
  const roster = state.students.map(student => {
    const member = members.get(student.id);
    const team = state.teams.find(team => team.id === member?.teamId);
    const paper = hasPaper(state, student.id);
    const joined = !!team && channelStudents.has(`${team.id}:${student.id}`);
    const step = !paper ? "paper" : joined ? "complete" : "invite";
    return { student, member, team, paper, joined, step };
  });
  const scoped = roster.filter(item => !teamFilter || (item.team?.id ?? "unplaced") === teamFilter);
  const counts = {
    paper: scoped.filter(item => item.step === "paper").length,
    invite: scoped.filter(item => item.step === "invite").length,
    complete: scoped.filter(item => item.step === "complete").length,
  };
  const active = stage ?? consentStages.find(([key]) => counts[key] > 0)?.[0] ?? "paper";
  const rows = scoped.filter(item => item.step === active);
  const lastPage = Math.max(0, Math.ceil(rows.length / 10) - 1);
  const currentPage = Math.min(page, lastPage);
  const paperCount = roster.filter(item => item.paper).length;
  const joinedCount = roster.filter(item => item.joined).length;

  return <section className="setup-task" aria-labelledby="participants-title">
    <div className="qa-heading">
      <h2 id="participants-title" tabIndex={-1}>동의 진행</h2>
      <Button aria-expanded={documents} aria-controls="consent-documents-panel" onClick={() => showDocuments(value => !value)}>동의서 PDF 등록</Button>
    </div>
    <div className="qa-progress">
      <label><span>종이 동의 <strong>{paperCount}/{roster.length}명</strong></span><progress max={Math.max(1, roster.length)} value={paperCount} /></label>
      <label><span>공식 채널 참여 <strong>{joinedCount}/{roster.length}명</strong></span><progress max={Math.max(1, roster.length)} value={joinedCount} /></label>
    </div>
    <div id="consent-documents-panel" hidden={!documents}>
      <ConsentDocuments courseId={state.courseId} students={state.students.filter(student => !hasPaper(state, student.id))}
        ready={!!state.pilot?.policyApproved} disabled={disabled} onUploaded={() => void controller.refresh()} />
    </div>
    <div className="qa-heading qa-consent-controls">
      <div className="qa-tabs" role="group" aria-label="동의 단계">
        {consentStages.map(([key, label]) => <Button key={key} variant="ghost" aria-pressed={active === key}
          onClick={() => { setStage(key); setPage(0); }}>{label} {counts[key]}</Button>)}
      </div>
      <label className="setup-choice"><span className="sr-only">동의 현황 팀</span>
        <select value={teamFilter} onChange={event => { setTeamFilter(event.target.value); setPage(0); }}>
          <option value="">모든 팀</option>
          {state.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          <option value="unplaced">미배치</option>
        </select>
      </label>
    </div>
    {rows.length ? <div className="qa-table-wrap">
      <table className="qa-table">
        <thead><tr><th scope="col">학생</th><th scope="col">팀</th><th scope="col">상태</th><th scope="col">다음 작업</th></tr></thead>
        <tbody>{rows.slice(currentPage * 10, currentPage * 10 + 10).map(({ student, team, member, step }) => <tr key={student.id}>
          <th scope="row">{student.displayName}</th><td>{team?.name ?? "미배치"}</td>
          <td><Badge tone={step === "complete" ? "success" : "warning"}>{step === "paper" ? "동의서 필요" : step === "complete" ? "완료" : team ? "채널 참여 대기" : "미배치"}</Badge></td>
          <td>{step === "paper" ? <Button variant="ghost" onClick={() => showDocuments(true)}>PDF 등록</Button>
            : step === "complete" ? "—"
            : !team || !member?.slackUserId ? <WorkspaceLink className="text-link" href={`${workspaceHref("students", state)}#${team ? "slack-links-title" : "students-title"}`}>{team ? "Slack 계정 연결" : "팀 배치"}</WorkspaceLink>
            : <Button variant="secondary" disabled={disabled} onClick={() => void controller.mutate(`teams/${team.id}/invite`, inviteTeamResponseSchema, { studentId: student.id }, "POST",
                result => result.status === "manual_invite_required" ? "Slack 관리자가 학생을 직접 초대한 뒤 새로고침하세요." : result.status === "already_member" ? "이미 채널에 참여한 학생입니다." : "공식 채널에 초대했습니다. 새로고침해 참여를 확인하세요.")}>공식 채널 초대</Button>}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="setup-empty">이 단계에 해당하는 학생이 없습니다.</p>}
    {lastPage > 0 && <div className="qa-pagination">
      <Button variant="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>이전</Button>
      <span>{currentPage + 1} / {lastPage + 1}</span>
      <Button variant="secondary" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>다음</Button>
    </div>}
  </section>;
}

/** Every team of the course at once: its collection status, what still blocks it, and its own start/stop button. */
function Activation({ state, controller, disabled, now }: SetupProps & { now: number }) {
  const { common, byTeam } = courseActivationReasons(state, now);
  const active = state.teams.filter(team => team.collectionStatus === "active").length;
  const startable = !common.length && state.teams.some(team => team.collectionStatus !== "active" && !(byTeam[team.id] ?? []).length);
  return (
    <details className="setup-task qa-disclosure qa-collection" open={startable}>
      <summary><h2 id="activate-title" tabIndex={-1}>수집 상태 <Badge tone="neutral">{active}/{state.teams.length}팀 수집 중</Badge></h2></summary>
      <div className="qa-pane">
      {common.length > 0 && <ul className="setup-reasons">{common.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      <ul className="setup-collection-list" aria-label="팀별 수집 상태">
        {state.teams.map(team => {
          const reasons = byTeam[team.id] ?? [];
          return <li key={team.id} className="setup-collection-row" style={teamColor(state, team.id)}>
            <div className="setup-collection-head"><strong>{team.name}</strong><CollectionBadge status={team.collectionStatus} /></div>
            {reasons.length > 0 && <ul className="setup-reasons">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
            <div className="setup-collection-action">
              {team.collectionStatus !== "active"
                ? <Button aria-label={`${team.name} 수집 활성화 요청`} disabled={disabled || common.length > 0 || reasons.length > 0}
                    onClick={() => void controller.mutate(`teams/${team.id}/activate`, activateTeamResponseSchema, {}, "POST", `${team.name} 수집을 시작했습니다.`)}>수집 활성화 요청</Button>
                : <Button variant="secondary" aria-label={`${team.name} 수집 중지`} disabled={disabled}
                    onClick={() => void controller.mutate(`teams/${team.id}/deactivate`, collectionStatusResponseSchema, {}, "POST", `${team.name} 수집을 중지했습니다.`)}>수집 중지</Button>}
            </div>
          </li>;
        })}
      </ul>
      </div>
    </details>
  );
}

function Participants({ state, controller, disabled, now }: SetupProps & { now: number }) {
  return <>
    <ConsentList state={state} controller={controller} disabled={disabled} />
    {state.teams.length > 0 && <Activation state={state} controller={controller} disabled={disabled} now={now} />}
  </>;
}

export default function SetupWizard({ view, initialSelection, hash, onSignedOut, replaceSelection }: {
  view: SetupView;
  initialSelection: ReturnType<typeof setupLocation>;
  hash: string;
  onSignedOut: () => void;
  replaceSelection(href: string): void;
}) {
  const [controller] = useState(() => new SetupController(onSignedOut, fetch, initialSelection, Date.now, view));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [now, setNow] = useState(Date.now());
  const visitedHash = useRef("");
  const { courseId, teamId } = state;
  const ownedCourse = state.courses.some(course => course.id === courseId);
  const waiting = Math.max(0, Math.ceil((state.retryAt - now) / 1000));
  const disabled = state.busy || waiting > 0;
  // Sections with something left to do start open; the rest stay folded.
  const studentsReady = state.students.length > 0 && state.students.every(student =>
    state.courseMembers.some(member => member.studentId === student.id && member.slackUserId));
  const consentWork = state.students.some(student => !hasPaper(state, student.id))
    || state.teams.some(team => team.collectionStatus !== "active");

  useEffect(() => {
    void controller.refresh();
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); controller.dispose(); };
  }, [controller]);
  useEffect(() => {
    if (view !== "setup" || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("teamplanet-slack");
    channel.onmessage = event => {
      if (event.data === "installation-returned") void controller.refresh();
    };
    if (initialSelection.outcome === "installed" || initialSelection.outcome === "reinstalled") {
      channel.postMessage("installation-returned");
    }
    return () => channel.close();
  }, [view, initialSelection.outcome, controller]);
  useEffect(() => {
    replaceSelection(workspaceHref(view, { courseId, teamId: view === "participants" || view === "students" ? teamId : undefined, outcome: initialSelection.outcome }));
  }, [view, courseId, teamId, initialSelection.outcome, replaceSelection]);
  useEffect(() => {
    if (!hash || visitedHash.current === hash || state.busy) return;
    const target = document.getElementById(hash.slice(1));
    if (target?.matches(".setup-task h2, #slack-links-title")) {
      if (target.id === "slack-links-title") {
        const disclosure = target.querySelector("details");
        if (disclosure) disclosure.open = true;
      }
      const group = target.closest<HTMLDetailsElement>(".student-section");
      if (group) group.open = true;
      target.focus();
      target.scrollIntoView({ block: "start" });
      visitedHash.current = hash;
    }
  }, [hash, view, state.busy, teamId]);

  return (
    <div className="setup-view" aria-busy={state.busy}>
      {(state.courses.length > 0 || view !== "setup" && view !== "inquiries" && !!state.connection) && <div className="workspace-tools">
        {state.courses.length > 0 && <ScopeControls state={state} controller={controller} disabled={disabled} view={view} newCourse={hash === "#new-course"} />}
        {view !== "inquiries" && (
          <Button variant="secondary" disabled={disabled} onClick={() => void controller.refresh()}>
            {waiting ? `${waiting}초 후 새로고침` : "새로고침"}
          </Button>
        )}
      </div>}
      <p className="setup-feedback" role="status">{state.notice}</p>
      {view === "setup" && initialSelection.outcome && <p className="form-notice" role="status">{oauthMessages[initialSelection.outcome]}</p>}
      {state.error && <p role="alert" className="form-error">{state.error}</p>}
      {view === "setup" && state.connection && !state.busy && !state.error && !state.courses.length && <section className="setup-task" aria-labelledby="first-course-title">
        <h2 id="first-course-title">첫 수업 만들기</h2>
        <CourseCreateForm controller={controller} disabled={disabled} />
      </section>}
      {view === "setup" && state.connection && <CourseSettings state={state} controller={controller} disabled={disabled} />}
      {(view === "students" || view === "participants") && ownedCourse && <div className="student-management-groups" key={courseId}>
        <details className="setup-task qa-disclosure student-section" open={view === "students" || !studentsReady}>
          <summary>학생 등록 및 팀 배치 <Badge tone="neutral">{state.students.length}명</Badge></summary>
          <div className="qa-pane"><StudentManagement state={state} controller={controller} disabled={disabled} /></div>
        </details>
        <details className="setup-task qa-disclosure student-section" id="student-consent-section" open={view === "participants" || studentsReady && consentWork}>
          <summary>학생 동의 및 팀별 수집</summary>
          <div className="qa-pane"><Participants state={state} controller={controller} disabled={disabled} now={now} /></div>
        </details>
      </div>}
      {view === "inquiries" && ownedCourse && <ProfessorInquiries key={courseId} courseId={courseId} />}
      {!ownedCourse && state.courses.length > 0 && !state.busy && !state.error && (
        <section className="setup-task setup-selection-hint"><h2>어떤 수업을 관리할까요?</h2><p>위에서 수업을 선택하면 이 화면의 작업을 시작할 수 있습니다.</p></section>
      )}
      {view !== "setup" && state.connection && state.courses.length === 0 && !state.busy && !state.error && (
        <section className="setup-task">
          <h2>수업을 먼저 등록해 주세요</h2>
          <WorkspaceLink className="button primary" href={workspaceHref("setup")}>수업 관리로 이동</WorkspaceLink>
        </section>
      )}
      {view === "inquiries" && state.error && (
        <Button variant="secondary" disabled={disabled} onClick={() => void controller.refresh()}>
          {waiting ? `${waiting}초 후 새로고침` : "새로고침"}
        </Button>
      )}
    </div>
  );
}
