import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type CSSProperties, type DragEvent, type SubmitEvent } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { Badge, Button, Input, TextField, TextareaField } from "./ui";
import {
  createTeamSchema, teamMemberSchema, setConsentSchema, consentSchema, inviteTeamResponseSchema, activateTeamResponseSchema,
  collectionStatusResponseSchema, competencyLabels, competencyKeys, customCompetencySchema, MAX_SELECTED_COMPETENCIES, rubricSelectionSchema, courseRubricResponseSchema, courseSchema,
  type SlackUser, type Student, type Team,
} from "@teamplanet/contracts";
import {
  SetupController, workspaceHref, courseActivationReasons, oauthMessages, parseStudentRows, suggestSlackUser, slackUserName,
  normalizeName, defaultTeamName, teamsToRegister, readStudentCsv, studentLine, type TeamRow, type setupLocation, type Schema, type SetupState,
} from "../lib/setup";
import CourseRegistration from "./CourseRegistration";
import TeamMatching from "./TeamMatching";
import ConsentDocuments from "./ConsentDocuments";
import ProfessorInquiries from "./ProfessorInquiries";
import { WorkspaceLink } from "./WorkspaceLink";
import CourseScheduleFields from "./CourseScheduleFields";
import { emptyScheduleDraft, readScheduleDraft, scheduleDraft, scheduleText } from "../lib/course-schedule";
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

function CourseCreateForm({ controller, disabled, onCreated }: { controller: SetupController; disabled: boolean; onCreated?(): void }) {
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState(emptyScheduleDraft);
  const [scheduleError, setScheduleError] = useState("");
  return (
    <form className="setup-edit" aria-label="수업 만들기" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      const read = readScheduleDraft(schedule);
      if ("error" in read) { setScheduleError(read.error); return; }
      setScheduleError("");
      void controller.createCourse(name.trim(), read.schedule).then(() => {
        if (!controller.getSnapshot().error) { setName(""); setSchedule(emptyScheduleDraft()); onCreated?.(); }
      });
    }}>
      <fieldset disabled={disabled}>
        <TextField label="수업 이름" required maxLength={200} value={name} onChange={event => setName(event.target.value)} />
        <CourseScheduleFields value={schedule} error={scheduleError} onChange={next => { setSchedule(next); setScheduleError(""); }} />
        <Button type="submit">만들기</Button>
      </fieldset>
    </form>
  );
}

/** #101: check and change the weekly slot of the selected course; clearing every day removes it. */
function CourseScheduleEditor({ state, controller, disabled }: SetupProps) {
  const saved = state.courses.find(course => course.id === state.courseId)?.schedule ?? null;
  const [draft, setDraft] = useState(() => scheduleDraft(saved));
  const [error, setError] = useState("");
  useEffect(() => setDraft(scheduleDraft(saved)), [saved]);
  const changed = JSON.stringify(readScheduleDraft(draft)) !== JSON.stringify({ schedule: saved });
  return (
    <form className="setup-edit course-schedule-edit" aria-label="수업 요일과 시간" onSubmit={event => {
      event.preventDefault();
      const read = readScheduleDraft(draft);
      if ("error" in read) { setError(read.error); return; }
      setError("");
      void controller.mutate(`courses/${state.courseId}/schedule`, courseSchema, { schedule: read.schedule }, "PUT",
        course => `수업 시간을 ${scheduleText(course.schedule)}(으)로 저장했습니다.`);
    }}>
      <fieldset disabled={disabled}>
        <CourseScheduleFields value={draft} error={error} onChange={next => { setDraft(next); setError(""); }}>
          {changed && <div className="course-schedule-save">
            <Button type="submit">저장</Button>
            <Button type="button" variant="ghost" onClick={() => { setDraft(scheduleDraft(saved)); setError(""); }}>되돌리기</Button>
          </div>}
        </CourseScheduleFields>
      </fieldset>
    </form>
  );
}

function AddCourseButton({ controller, disabled }: { controller: SetupController; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button disabled={disabled} onClick={() => setOpen(true)}>수업 추가</Button>
    <Dialog open={open} onClose={setOpen} className="setup-dialog">
      <DialogBackdrop className="setup-dialog-backdrop" />
      <div className="setup-dialog-position">
        <DialogPanel className="setup-dialog-panel">
          <DialogTitle as="h2">수업 추가</DialogTitle>
          <CourseCreateForm controller={controller} disabled={disabled} onCreated={() => setOpen(false)} />
          <Button variant="ghost" onClick={() => setOpen(false)}>취소</Button>
        </DialogPanel>
      </div>
    </Dialog>
  </>;
}

function ScopeControls({ state, controller, disabled, view }: SetupProps & { view: SetupView }) {
  return (
    <div className="setup-scope">
      <div className="setup-course-pick"><label className="setup-choice">
        수업
        <select disabled={disabled || !state.courses.length} value={state.courseId} onChange={event => void controller.select(event.target.value)}>
          <option value="">{state.courses.length ? "수업 선택" : state.busy ? "수업 확인 중…" : "등록된 수업 없음"}</option>
          {state.courses.map(course => <option key={course.id} value={course.id}>{course.name}</option>)}
        </select>
      </label>{view === "setup" && <AddCourseButton controller={controller} disabled={disabled} />}</div>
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
function TeamListItem({ state, team, deleting, checked, onCheck }: {
  state: SetupState; team: Team; deleting: boolean; checked: boolean; onCheck(checked: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const members = state.courseMembers.filter(member => member.teamId === team.id)
    .map(member => state.students.find(student => student.id === member.studentId)?.displayName ?? "이름 확인 필요");
  const used = members.length > 0 || team.collectionStatus !== "inactive";
  const panel = `team-members-${team.id}`;
  const summary = <><span className="setup-team-dot" style={teamColor(state, team.id)} aria-hidden="true" /><strong>{team.name}</strong><CollectionBadge status={team.collectionStatus} /><span className="setup-team-count">학생 {members.length}명</span></>;
  return (
    <li>
      {deleting
        ? <label className="setup-team-row setup-team-check" data-used={used}>
            <input type="checkbox" checked={checked} disabled={used} onChange={event => onCheck(event.target.checked)} />
            {summary}{used && <span>학생이 있어 지울 수 없음</span>}
          </label>
        : <button type="button" className="setup-team-row setup-team-toggle" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(value => !value)}>
            <span className="setup-team-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>{summary}
          </button>}
      <div id={panel} hidden={!open || deleting} className="setup-team-members">
        {members.length ? <ul>{members.map((name, index) => <li key={index}>{name}</li>)}</ul> : <p>배치된 학생이 없습니다.</p>}
      </div>
    </li>
  );
}

const emptyTeamRow = (): TeamRow => ({ name: "", channel: "" });
function TeamSettings({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  const connected = state.connection?.status === "connected";
  const [rows, setRows] = useState([emptyTeamRow()]);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const existing = state.teams.map(team => team.name);
  // Exactly one blank row at the end: typing in it opens the next one, clearing the row above closes the extra one.
  const editRow = (index: number, patch: Partial<TeamRow>) => setRows(current => {
    const next = current.map((row, i) => i === index ? { ...row, ...patch } : row);
    const blank = (row: TeamRow) => !row.name.trim() && !row.channel.trim();
    while (next.length > 1 && blank(next.at(-1)!) && blank(next.at(-2)!)) next.pop();
    return blank(next.at(-1)!) ? next : [...next, emptyTeamRow()];
  });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const teams = teamsToRegister(rows, existing);
    const invalid = teams.findIndex(team => !createTeamSchema.safeParse({ ...team, courseId: state.courseId, workspaceId: state.connection?.workspace?.id }).success);
    if (invalid >= 0) { setError(`${teams[invalid]!.name}의 이름이나 Slack 채널을 확인해 주세요. 기존 채널은 채널 링크나 C로 시작하는 채널 ID를 붙여넣으세요.`); return; }
    setError("");
    void controller.registerTeams(teams).then(() => { if (!controller.getSnapshot().error) setRows([emptyTeamRow()]); });
  }
  const stopDeleting = () => { setDeleting(false); setSelected([]); };
  const remove = () => void controller.deleteTeams(selected).then(stopDeleting);

  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="team-setup-title">
      <h2 id="team-setup-title" tabIndex={-1}>팀</h2>
      {state.teams.length > 0 ? <ul className="setup-team-list">
        {state.teams.map(team => <TeamListItem key={team.id} state={state} team={team} deleting={deleting} checked={selected.includes(team.id)}
          onCheck={checked => setSelected(current => checked ? [...current, team.id] : current.filter(id => id !== team.id))} />)}
      </ul> : <p>아직 등록된 팀이 없습니다.</p>}
      {!connected && <p>팀을 등록하려면 먼저 Slack을 연결하세요.</p>}
      {connected && deleting && <div className="setup-actions">
        <Button variant="secondary" disabled={disabled} onClick={stopDeleting}>취소</Button>
        <Button variant="danger" disabled={disabled || !selected.length} onClick={remove}>선택한 팀 지우기{selected.length ? ` (${selected.length})` : ""}</Button>
      </div>}
      {connected && !deleting && <form className="setup-edit" onSubmit={submit} aria-label="팀 추가">
        <fieldset disabled={disabled}>
          <div className="setup-team-rows" role="group" aria-label="추가할 팀">
            <div className="setup-team-input setup-team-head" aria-hidden="true"><span>팀 이름</span><span>기존 Slack 채널 사용(선택)</span></div>
            {rows.map((row, index) => (
              <div className="setup-team-input" key={index}>
                <Input aria-label={`팀 ${index + 1} 이름`} maxLength={200} placeholder={defaultTeamName(existing, index)} value={row.name} onChange={event => editRow(index, { name: event.target.value })} />
                <Input aria-label={`팀 ${index + 1} 기존 Slack 채널(선택)`} placeholder="비우면 새 채널을 만듭니다" value={row.channel} onChange={event => editRow(index, { channel: event.target.value })} />
              </div>
            ))}
          </div>
          <div className="setup-actions">
            {state.teams.length > 0 && <Button variant="secondary" onClick={() => { setDeleting(true); setError(""); }}>지우기</Button>}
            <Button type="submit">추가</Button>
          </div>
        </fieldset>
        {error && <p role="alert" className="form-error">{error}</p>}
      </form>}
    </section>
  );
}

/** Students of the course: add them (a toggle, open while the course has none), then place them into teams. */
function StudentSettings({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  // connection is null until the first load finishes, so an unloaded course does not count as empty.
  const empty = !state.busy && !state.error && !!state.connection && state.students.length === 0;
  const [open, setOpen] = useState(false), [deleting, setDeleting] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!state.students.length) setDeleting(false); }, [state.students.length]);
  // No students yet: open the add form, and once teams exist (so they can be placed) put the cursor in it.
  const focus = empty && state.teams.length > 0;
  useEffect(() => { if (empty) setOpen(true); }, [empty]);
  useEffect(() => {
    if (focus) requestAnimationFrame(() => panel.current?.querySelector("textarea")?.focus());
  }, [focus]);
  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="students-title">
      <div className="setup-task-heading">
        <h2 id="students-title" tabIndex={-1}>학생 <span className="setup-count">{state.students.length}명</span></h2>
        <div className="setup-task-tools">
          <Button aria-expanded={open} aria-controls="student-add-panel" onClick={() => { setOpen(value => !value); setDeleting(false); }}>학생 추가</Button>
          <Button variant="secondary" className={deleting ? "setup-delete-mode" : undefined} aria-pressed={deleting} disabled={!state.students.length}
            onClick={() => { setDeleting(value => !value); setOpen(false); }}>{deleting ? "삭제 완료" : "학생 삭제"}</Button>
        </div>
      </div>
      <div id="student-add-panel" ref={panel} hidden={!open}>
        <StudentImport state={state} controller={controller} disabled={disabled} />
      </div>
      <CourseRegistration courseId={state.courseId} disabled={disabled} onConfirmed={() => void controller.refresh()} />
      {state.students.length > 0 && <StudentPlacement state={state} controller={controller} disabled={disabled} deleting={deleting} />}
    </section>
  );
}

function CourseSettings({ state, controller, disabled }: SetupProps) {
  const connected = state.connection?.status === "connected";
  const steps = [
    { key: "slack", label: "Slack 연결", done: connected },
    { key: "period", label: "수업 기간", done: !!state.pilot?.policyApproved && !!state.pilot.startsAt && !!state.pilot.endsAt },
    { key: "teams", label: "팀 등록", done: state.teams.length > 0 },
    { key: "rubric", label: "분석 역량", done: !!state.rubric?.selection },
  ];
  const ready = steps.every(step => step.done);
  // The one section that holds the next thing to do gets the purple outline; when every step is done, the next step does.
  const current = state.busy ? "" : steps.find(step => !step.done)?.key ?? "next";
  useArrival(current);

  return (
    <>
      <section className={taskClass(current === "slack")} aria-current={current === "slack" ? "step" : undefined} aria-labelledby="slack-setup-title">
        <div className="setup-task-heading setup-slack-heading">
          <h2 id="slack-setup-title" tabIndex={-1}>Slack 연결</h2>
          <p className="setup-status">
            {state.connection && <SlackConnectionBadge status={state.connection.status} />}
          </p>
        </div>
        {!!state.connection?.missingScopes.length && <p className="form-error">필요한 권한: {state.connection.missingScopes.join(", ")}</p>}
        {state.connection && (state.connection.status === "connected" && !state.connection.missingScopes.length
          ? <a className="button secondary" href="/v1/slack/install" target="_blank" rel="noopener">다시 연결</a>
          : <a className="button primary" href="/v1/slack/install" target="_blank" rel="noopener">Slack 연결하기</a>)}
      </section>

      {state.courseId && <>
        <section className={taskClass(current === "period")} aria-current={current === "period" ? "step" : undefined} aria-labelledby="course-setup-title">
          <h2 id="course-setup-title" tabIndex={-1}>수업 기간과 동의서</h2>
          <CourseScheduleEditor key={`schedule-${state.courseId}`} state={state} controller={controller} disabled={disabled} />
          <CoursePeriod key={state.courseId} courseId={state.courseId} pilot={state.pilot} controller={controller} disabled={disabled} />
        </section>
        <TeamSettings key={state.courseId} state={state} controller={controller} disabled={disabled} current={current === "teams"} />
        <RubricSettings key={`rubric-${state.courseId}`} state={state} controller={controller} disabled={disabled} current={current === "rubric"} />
        <section className={taskClass(current === "next", "setup-next-step")} aria-current={current === "next" ? "step" : undefined} aria-labelledby="next-step-title">
          <h2 id="next-step-title">다음 단계: 학생 관리</h2>
          <StepList steps={steps} />
          {ready && <p>수업 준비가 끝났습니다.</p>}
          <WorkspaceLink className={`button ${ready ? "primary" : "secondary"}`} href={workspaceHref("students", { courseId: state.courseId })}>학생 관리로 이동</WorkspaceLink>
        </section>
      </>}

      <details className="setup-task setup-policy-notes setup-data-policy">
        <summary>수집 범위와 데이터 처리 안내</summary>
        <p>성인 내부 파일럿의 동의된 공식 공개 채널만 수집합니다. DM·사적 채널은 제외합니다. 실제 표시명·동의된 프로젝트 이미지 원본은 Qwen/DeepInfra ZDR로 실행 중 전송되며, 원문·이미지를 서비스에 영구 복제하지 않습니다. 교수의 최종 검토를 유지하고 요약·리포트는 수업 종료 후 3개월에 삭제합니다.</p>
      </details>
    </>
  );
}

function StepList({ steps }: { steps: { label: string; done: boolean }[] }) {
  return <ol className="setup-steps">
    {steps.map(step => <li key={step.label} data-done={step.done}><span aria-hidden="true">{step.done ? "✓" : "·"}</span>{step.label}<span className="sr-only">{step.done ? " 완료" : " 필요"}</span></li>)}
  </ol>;
}

/** #96: roster, QR registration, matching, placement and Slack accounts: the student work of the first weeks. */
function StudentManagement({ state, controller, disabled }: SetupProps) {
  const placed = (id: string) => state.courseMembers.some(member => member.studentId === id);
  const steps = [
    { key: "students", label: "학생 등록과 팀 배치", done: state.students.length > 0 && state.students.every(student => placed(student.id)) },
    { key: "slack", label: "Slack 계정 연결", done: state.courseMembers.length > 0 && state.courseMembers.every(member => member.slackUserId) },
  ];
  const ready = steps.every(step => step.done);
  const current = state.busy ? "" : steps[0]!.done ? "next" : "students";
  useArrival(current);
  return <>
    <StudentSettings state={state} controller={controller} disabled={disabled} current={current === "students"} />
    {state.teams.length > 0 && state.students.length > 0 && <TeamMatching courseId={state.courseId}
      teams={state.teams} students={state.students} disabled={disabled} onApproved={() => void controller.refresh()} />}
    <SlackLinks state={state} controller={controller} disabled={disabled} />
    <section className={taskClass(current === "next", "setup-next-step")} aria-current={current === "next" ? "step" : undefined} aria-labelledby="students-next-title">
      <h2 id="students-next-title">다음 단계: 학생 동의</h2>
      <StepList steps={steps} />
      <WorkspaceLink className={`button ${ready ? "primary" : "secondary"}`} href={workspaceHref("participants", { courseId: state.courseId, teamId: state.teams[0]?.id })}>학생 동의로 이동</WorkspaceLink>
    </section>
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
    <form className="setup-edit" onSubmit={submit} aria-label="학생 추가">
      <fieldset disabled={disabled}>
        <TextareaField label="학생 이름" rows={5} value={text} onChange={event => setText(event.target.value)} placeholder={"홍길동\n김하늘, 2팀"} />
        {loaded && <p className="form-notice" role="status">{loaded}</p>}
        <input ref={picker} type="file" accept=".csv,text/csv" hidden onChange={event => void load(event)} />
        <div className="setup-actions">
          <Button variant="secondary" onClick={() => picker.current?.click()}>CSV 불러오기</Button>
          <Button type="submit">추가</Button>
        </div>
      </fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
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
  // studentId -> target team id, or OUT to take the student out of its team.
  const [pending, setPending] = useState<Record<string, string>>({});
  const placedIn = new Map(state.courseMembers.map(member => [member.studentId, member.teamId]));
  const teamName = (teamId: string) => state.teams.find(team => team.id === teamId)?.name ?? "";
  const queued = state.students.filter(student => pending[student.id]);
  // Clicking with `teamId` chosen: its own student leaves (or stays, if already leaving), any other joins it (or not).
  const place = (studentId: string, teamId: string, toggle = true) => {
    const placed = placedIn.get(studentId);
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
    if (id) place(id, target, false);
  };

  if (!state.teams.length && !deleting) return <p>팀을 등록하면 학생을 팀에 배치할 수 있습니다.</p>;
  return (
    <div className="setup-placement" data-mode={deleting ? "delete" : undefined}>
      {!deleting && <div className="setup-assign-bar" role="group" aria-label="배치할 팀">
        {state.teams.map(team => {
          const count = state.students.filter(student => (pending[student.id] ?? placedIn.get(student.id)) === team.id).length;
          return <button key={team.id} type="button" className="setup-team-button" style={teamColor(state, team.id)} aria-pressed={active === team.id} disabled={disabled}
            aria-label={`${team.name}, 학생 ${count}명`}
            onClick={() => setActive(current => current === team.id ? "" : team.id)}
            onDragOver={event => event.preventDefault()} onDrop={drop(team.id)}>
            <span className="setup-team-button-name">{team.name}</span>
            <span className="setup-team-button-count" aria-hidden="true">{count}명</span>
          </button>;
        })}
      </div>}
      <ul className="setup-student-grid" aria-label={deleting ? "삭제할 학생" : "학생 목록"}>
        {state.students.map(student => {
          const placed = placedIn.get(student.id), target = pending[student.id];
          const team = target === OUT ? undefined : target ?? placed;
          // One team name only: the target of a pending move, else the current team (struck through when leaving).
          const shown = target && target !== OUT ? teamName(target) : placed ? teamName(placed) : "";
          const spoken = target === OUT ? `${teamName(placed!)}에서 빼기` : target && placed ? `${teamName(placed)}에서 ${shown}(으)로` : shown;
          if (deleting) return <li key={student.id}>
            <button type="button" className="setup-student-chip" data-state="delete" aria-label={`${student.displayName} 삭제`} disabled={disabled}
              onClick={() => { cancel(student.id); void controller.deleteStudent(student); }}>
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
  const suggestion = (student: Student) => suggestSlackUser(student.displayName, free);
  const accountOf = (student: Student) => accounts[student.id] ?? suggestion(student)?.user.id ?? "";
  const chosen = new Set(unlinked.map(accountOf).filter(Boolean));
  const ready = unlinked.filter(student => accountOf(student));
  const linked = state.courseMembers.filter(member => member.slackUserId).length;
  if (state.connection?.status !== "connected" || !state.courseMembers.length) return null;
  return (
    <section className="setup-task" aria-labelledby="slack-links-title">
      <div className="setup-task-heading">
        <h2 id="slack-links-title" tabIndex={-1}>Slack 계정 연결</h2>
        <p className="setup-status"><Badge tone={unlinked.length ? "warning" : "success"}>{linked}/{state.courseMembers.length}명 연결</Badge></p>
      </div>
      {!unlinked.length ? <p>팀에 배치된 학생 모두 Slack 계정이 연결됐습니다.</p> : <>
        <div className="setup-accounts">
          {unlinked.map(student => state.slackUsers ? <label key={student.id} className="setup-choice">{student.displayName}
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
    </section>
  );
}

const consentOf = (state: SetupState, studentId: string) => state.courseConsents.find(item => item.studentId === studentId);
const hasPaper = (state: SetupState, studentId: string) => {
  const consent = consentOf(state, studentId);
  return consent?.status === "granted" && consent.version === state.pilot?.consentVersion;
};

/** Paper consent follows the course. Channel membership follows the current team. */
function ParticipantSteps({ state, controller, disabled, team, student }: SetupProps & { team: Team; student: Student }) {
  const paper = hasPaper(state, student.id);
  const inChannel = !!state.courseMemberships.find(item => item.teamId === team.id)?.members.find(item => item.studentId === student.id)?.inChannel;
  return <>
    <div className="setup-participant-status">
      <Badge tone={paper ? "success" : "neutral"}>① 종이 동의</Badge>
      <Badge tone={inChannel ? "success" : "neutral"}>② 채널 참여</Badge>
    </div>
    <div className="setup-participant-work">
      {!paper ? <p className="field-help">동의서 PDF를 기다립니다.</p>
      : !inChannel && !state.courseMembers.find(member => member.studentId === student.id)?.slackUserId ? <p className="field-help">채널에 초대하려면 <WorkspaceLink className="text-link" href={`${workspaceHref("students", state)}#slack-links-title`}>학생 관리</WorkspaceLink>에서 Slack 계정을 연결하세요.</p>
      : !inChannel ? <Button variant="secondary" disabled={disabled} onClick={() => void controller.mutate(`teams/${team.id}/invite`, inviteTeamResponseSchema, { studentId: student.id }, "POST", result => result.status === "manual_invite_required" ? "자동 초대가 불가능합니다. Slack 관리자가 해당 학생을 직접 초대하고 새로고침하세요." : result.status === "already_member" ? "이미 채널에 참여한 학생입니다." : "초대했습니다. 새로고침해 채널 참여를 확인하세요.")}>공식 채널 초대</Button>
      : <p className="form-notice">모든 단계를 마쳤습니다.</p>}
    </div>
  </>;
}

/** The steps as boxes, each with how many placed students finished it; the first unfinished one is marked. */
function ConsentSteps({ state, placed }: { state: SetupState; placed: { team: Team; student: Student }[] }) {
  const paper = placed.filter(({ student }) => hasPaper(state, student.id));
  const joined = placed.filter(({ team, student }) => !!state.courseMemberships.find(item => item.teamId === team.id)?.members.find(item => item.studentId === student.id)?.inChannel);
  const steps = [
    { title: "종이 동의 기록", done: paper.length },
    { title: "공식 채널 참여", done: joined.length },
  ];
  const next = placed.length ? steps.findIndex(step => step.done < placed.length) : -1;
  return <ol className="setup-consent-steps">
    {steps.map((step, index) => {
      const complete = placed.length > 0 && step.done === placed.length;
      return <li key={step.title} data-state={complete ? "done" : index === next ? "next" : undefined} aria-current={index === next ? "step" : undefined}>
        <span className="setup-step-number" aria-hidden="true">{complete ? "✓" : index + 1}</span>
        <strong>{step.title}</strong>
        <span className="setup-step-progress">{complete ? "완료" : `${step.done}/${placed.length}명`}</span>
      </li>;
    })}
  </ol>;
}

/** Consent for the course: one PDF of signed forms records everyone in it (#94); channel invites follow per team. */
function ConsentList({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  const placed = state.teams.flatMap(team => state.students
    .filter(student => state.courseMembers.some(member => member.studentId === student.id && member.teamId === team.id))
    .map(student => ({ team, student })));
  const unplaced = state.students.filter(student => !state.courseMembers.some(member => member.studentId === student.id)).length;
  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="participants-title">
      <h2 id="participants-title" tabIndex={-1}>학생 <span className="setup-count">{placed.length}명</span></h2>
      <ConsentSteps state={state} placed={placed} />
      <ConsentDocuments courseId={state.courseId} students={state.students.filter(student => !hasPaper(state, student.id))}
        ready={!!state.pilot?.policyApproved} disabled={disabled} onUploaded={() => void controller.refresh()} />
      {unplaced > 0 && <p><WorkspaceLink className="text-link" href={`${workspaceHref("students", state)}#students-title`}>팀에 배치되지 않은 학생 {unplaced}명</WorkspaceLink></p>}
      {!state.students.length && !state.busy && <p>아직 학생이 없습니다. <WorkspaceLink className="text-link" href={`${workspaceHref("students", state)}#students-title`}>학생 관리</WorkspaceLink>에서 학생을 추가하세요.</p>}
      <ul className="setup-roster">
        {placed.map(({ team, student }) => <li key={student.id} className="setup-roster-row">
          <div className="setup-roster-head">
            <h3>{student.displayName}</h3>
            <Badge tone="accent">{team.name}</Badge>
          </div>
          <ParticipantSteps state={state} controller={controller} disabled={disabled} team={team} student={student} />
        </li>)}
      </ul>
    </section>
  );
}

/** Every team of the course at once: its collection status, what still blocks it, and its own start/stop button. */
function Activation({ state, controller, disabled, now, current }: SetupProps & { now: number; current: boolean }) {
  const { common, byTeam } = courseActivationReasons(state, now);
  const active = state.teams.filter(team => team.collectionStatus === "active").length;
  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="activate-title">
      <h2 id="activate-title" tabIndex={-1}>수집 상태 <span className="setup-count">{active}/{state.teams.length}팀 수집 중</span></h2>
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
    </section>
  );
}

function Participants({ state, controller, disabled, now }: SetupProps & { now: number }) {
  const unfinished = state.students.some(student => {
    const member = state.courseMembers.find(item => item.studentId === student.id);
    if (!member) return false;
    const inChannel = state.courseMemberships.find(item => item.teamId === member.teamId)?.members.find(item => item.studentId === student.id)?.inChannel;
    return !hasPaper(state, student.id) || !inChannel;
  });
  const current = state.busy ? "" : unfinished ? "consent" : state.teams.some(team => team.collectionStatus !== "active") ? "activate" : "";
  useArrival(current);
  return (
    <>
      <ConsentList state={state} controller={controller} disabled={disabled} current={current === "consent"} />
      {state.teams.length > 0 && <Activation state={state} controller={controller} disabled={disabled} now={now} current={current === "activate"} />}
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
  const [controller] = useState(() => new SetupController(onSignedOut, fetch, initialSelection, Date.now, view));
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
    replaceSelection(workspaceHref(view, { courseId, teamId: view === "participants" ? teamId : undefined, outcome: initialSelection.outcome }));
  }, [view, courseId, teamId, initialSelection.outcome, replaceSelection]);
  useEffect(() => {
    if (!hash || visitedHash.current === hash || state.busy) return;
    const target = document.getElementById(hash.slice(1));
    if (target?.matches(".setup-task h2")) {
      target.focus();
      target.scrollIntoView({ block: "start" });
      visitedHash.current = hash;
    }
  }, [hash, view, state.busy, teamId]);

  return (
    <div className="setup-view" aria-busy={state.busy}>
      <div className="setup-tools">
        {state.courses.length > 0 && <ScopeControls state={state} controller={controller} disabled={disabled} view={view} />}
        {view !== "inquiries" && (
          <Button disabled={disabled} onClick={() => void controller.refresh()}>
            {waiting ? `${waiting}초 후 새로고침` : "새로고침"}
          </Button>
        )}
      </div>
      <p className="setup-feedback" role="status">{state.notice}</p>
      {view === "setup" && initialSelection.outcome && <p className="form-notice" role="status">{oauthMessages[initialSelection.outcome]}</p>}
      {state.error && <p role="alert" className="form-error">{state.error}</p>}
      {view === "setup" && !state.busy && !state.error && !state.courses.length && <section className="setup-task" aria-labelledby="first-course-title">
        <h2 id="first-course-title">첫 수업 만들기</h2>
        <CourseCreateForm controller={controller} disabled={disabled} />
      </section>}
      {view === "setup" && <CourseSettings state={state} controller={controller} disabled={disabled} />}
      {view === "students" && ownedCourse && <StudentManagement key={courseId} state={state} controller={controller} disabled={disabled} />}
      {view === "participants" && ownedCourse && <Participants key={courseId} state={state} controller={controller} disabled={disabled} now={now} />}
      {view === "inquiries" && ownedCourse && <ProfessorInquiries key={courseId} courseId={courseId} />}
      {view !== "setup" && !ownedCourse && !state.busy && !state.error && (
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
