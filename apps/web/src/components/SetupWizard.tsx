import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type CSSProperties, type DragEvent, type SubmitEvent } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { Badge, Button, Input, TextField, TextareaField } from "./ui";
import {
  createTeamSchema, teamMemberSchema, setConsentSchema, consentSchema, inviteTeamResponseSchema, activateTeamResponseSchema,
  collectionStatusResponseSchema, competencyLabels, competencyKeys, rubricSelectionSchema, courseRubricResponseSchema,
  type SlackUser, type Student, type Team,
} from "@teamplanet/contracts";
import {
  SetupController, workspaceHref, activationReasons, oauthMessages, parseStudentRows, suggestSlackUser, slackUserName,
  normalizeName, defaultTeamName, teamsToRegister, readStudentCsv, studentLine, type TeamRow, type setupLocation, type Schema, type SetupState,
} from "../lib/setup";
import ConsentInvitation from "./ConsentInvitation";
import ProfessorInquiries from "./ProfessorInquiries";
import { WorkspaceLink } from "./WorkspaceLink";
import { SlackConnectionBadge } from "./SlackConnectionBadge";
import { CoursePeriod } from "./CoursePeriod";
import { CollectionBadge } from "./CollectionBadge";

type SetupView = "setup" | "participants" | "inquiries";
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
  return (
    <form className="setup-edit" aria-label="수업 만들기" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      void controller.createCourse(name.trim()).then(() => { if (!controller.getSnapshot().error) { setName(""); onCreated?.(); } });
    }}>
      <fieldset disabled={disabled}>
        <TextField label="수업 이름" required maxLength={200} value={name} onChange={event => setName(event.target.value)} />
        <Button type="submit">만들기</Button>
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
          <p>새 수업을 만들면 바로 그 수업의 설정으로 이동합니다.</p>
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

function RubricSettings({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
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
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="rubric-title">
      <h2 id="rubric-title" tabIndex={-1}>분석 역량</h2>
      <p>새 분석에 사용할 역량을 1~4개 선택하세요. 이미 실행한 분석의 평가 기준은 유지됩니다.</p>
      <fieldset className="setup-rubric" disabled={disabled}>
        <legend>분석에 사용할 역량</legend>
        {competencyKeys.map(key => (
          <label className="setup-check" key={key}>
            <input type="checkbox" checked={selected.includes(key)} onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
            <span><strong>{competencyLabels[key]}</strong><span>{competencyDescriptions[key]}</span></span>
          </label>
        ))}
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
        {members.length ? <ul>{members.map((name, index) => <li key={index}>{name}</li>)}</ul> : <p>배치된 학생이 없습니다. 아래 학생에서 이 팀에 배치하세요.</p>}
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
  // Typing in the last row opens the next one, so there is always one blank row to add another team.
  const editRow = (index: number, patch: Partial<TeamRow>) => setRows(current => {
    const next = current.map((row, i) => i === index ? { ...row, ...patch } : row);
    const last = next.at(-1)!;
    return last.name.trim() || last.channel.trim() ? [...next, emptyTeamRow()] : next;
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
        <p className="field-help">지울 팀을 고르세요. 학생이 배치됐거나 수집 기록이 있는 팀은 지울 수 없습니다. Slack 채널은 그대로 남습니다.</p>
        <Button variant="secondary" disabled={disabled} onClick={stopDeleting}>취소</Button>
        <Button variant="danger" disabled={disabled || !selected.length} onClick={remove}>선택한 팀 지우기{selected.length ? ` (${selected.length})` : ""}</Button>
      </div>}
      {connected && !deleting && <form className="setup-edit" onSubmit={submit} aria-label="팀 등록">
        <fieldset disabled={disabled}>
          <p className="field-help">팀 이름을 비우면 흐리게 보이는 이름(다음 번호)으로 등록합니다. 기존 채널을 비우면 팀마다 새 공개 채널을 만들고, 이미 쓰는 채널이 있으면 Slack 채널 링크를 붙여넣으세요.</p>
          <div className="setup-team-rows" role="group" aria-label="등록할 팀">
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
            <Button type="submit">등록</Button>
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
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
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
        <Button aria-expanded={open} aria-controls="student-add-panel" onClick={() => setOpen(value => !value)}>학생 추가</Button>
      </div>
      <div id="student-add-panel" ref={panel} hidden={!open}>
        <StudentImport state={state} controller={controller} disabled={disabled} />
      </div>
      {state.students.length > 0 && <StudentPlacement state={state} controller={controller} disabled={disabled} />}
    </section>
  );
}

function CourseSettings({ state, controller, disabled }: SetupProps) {
  const connected = state.connection?.status === "connected";
  const steps = [
    { key: "slack", label: "Slack 연결", done: connected },
    { key: "period", label: "수업 기간과 동의서 버전", done: !!state.pilot?.policyApproved && !!state.pilot.startsAt && !!state.pilot.endsAt },
    { key: "teams", label: "팀 등록", done: state.teams.length > 0 },
    { key: "students", label: "학생 팀 배치", done: state.students.length > 0 && state.students.every(student => state.courseMembers.some(member => member.studentId === student.id)) },
    { key: "rubric", label: "분석 역량", done: !!state.rubric?.selection },
  ];
  const ready = steps.every(step => step.done);
  // The one section that holds the next thing to do gets the purple outline; when every step is done, the next step does.
  const current = state.busy ? "" : steps.find(step => !step.done)?.key ?? "next";
  useArrival(current);

  return (
    <>
      <section className={taskClass(current === "slack")} aria-current={current === "slack" ? "step" : undefined} aria-labelledby="slack-setup-title">
        <div className="setup-task-heading">
          <h2 id="slack-setup-title" tabIndex={-1}>Slack 연결</h2>
          <p className="setup-status">
            {state.connection && <SlackConnectionBadge status={state.connection.status} />}
          </p>
        </div>
        {!!state.connection?.missingScopes.length && <p className="form-error">필요한 권한: {state.connection.missingScopes.join(", ")}</p>}
        {state.connection && <a className="button primary" href="/v1/slack/install" target="_blank" rel="noopener">
          Slack 연결하기
        </a>}
      </section>

      {state.courseId && <>
        <section className={taskClass(current === "period")} aria-current={current === "period" ? "step" : undefined} aria-labelledby="course-setup-title">
          <h2 id="course-setup-title" tabIndex={-1}>수업 기간과 동의서</h2>
          <CoursePeriod key={state.courseId} courseId={state.courseId} pilot={state.pilot} controller={controller} disabled={disabled} />
        </section>
        <TeamSettings key={state.courseId} state={state} controller={controller} disabled={disabled} current={current === "teams"} />
        <StudentSettings key={`students-${state.courseId}`} state={state} controller={controller} disabled={disabled} current={current === "students"} />
        <SlackLinks key={`slack-${state.courseId}`} state={state} controller={controller} disabled={disabled} />
        <RubricSettings key={`rubric-${state.courseId}`} state={state} controller={controller} disabled={disabled} current={current === "rubric"} />
        <section className={taskClass(current === "next", "setup-next-step")} aria-current={current === "next" ? "step" : undefined} aria-labelledby="next-step-title">
          <h2 id="next-step-title">다음 단계: 학생 동의</h2>
          <ol className="setup-steps">
            {steps.map(step => <li key={step.label} data-done={step.done}><span aria-hidden="true">{step.done ? "✓" : "·"}</span>{step.label}<span className="sr-only">{step.done ? " 완료" : " 필요"}</span></li>)}
          </ol>
          <p>{ready ? "수업 준비가 끝났습니다." : "남은 항목을 마치면 학생 동의를 시작할 수 있습니다."}</p>
          <WorkspaceLink className={`button ${ready ? "primary" : "secondary"}`} href={workspaceHref("participants", { courseId: state.courseId, teamId: state.teams[0]?.id })}>학생 동의로 이동</WorkspaceLink>
        </section>
      </>}

      <details className="setup-task setup-policy-notes setup-data-policy">
        <summary>수집 범위와 데이터 처리 안내</summary>
        <p>성인 내부 파일럿의 동의된 공식 공개 채널만 수집합니다. DM·사적 채널은 제외합니다. 실제 표시명·동의된 프로젝트 이미지 원본은 Qwen/DeepInfra ZDR로 실행 중 전송되며, 원문·이미지를 서비스에 영구 복제하지 않습니다. 교수의 최종 검토를 유지하고 요약·리포트는 수업 종료 후 3개월에 삭제합니다.</p>
      </details>
    </>
  );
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
        <p className="field-help">한 줄에 한 명씩 붙여넣거나 CSV로 불러오세요. CSV는 학번·이름·학과·학년 같은 열이 있어도 이름 열만 찾아 가져오고 나머지는 저장하지 않습니다. 팀이 이미 정해졌다면 "이름, 팀 이름"처럼 적어도 됩니다.</p>
        <TextareaField label="학생 이름" rows={5} value={text} onChange={event => setText(event.target.value)} placeholder={"홍길동\n김하늘, 2팀"} />
        {loaded && <p className="form-notice" role="status">{loaded}</p>}
        <input ref={picker} type="file" accept=".csv,text/csv" hidden onChange={event => void load(event)} />
        <div className="setup-actions">
          <Button variant="secondary" onClick={() => picker.current?.click()}>CSV 불러오기</Button>
          <Button type="submit">등록</Button>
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
 * A student with a consent record or in a collecting team stays put (the server refuses too).
 * No Slack account is needed here; that is linked in its own section.
 */
const OUT = "out";
function StudentPlacement({ state, controller, disabled }: SetupProps) {
  const [active, setActive] = useState("");
  // studentId -> target team id, or OUT to take the student out of its team.
  const [pending, setPending] = useState<Record<string, string>>({});
  const placedIn = new Map(state.courseMembers.map(member => [member.studentId, member.teamId]));
  const teamName = (teamId: string) => state.teams.find(team => team.id === teamId)?.name ?? "";
  // Moving is always possible (the consent moves along); taking a student out is not once a record hangs on it.
  const locked = (studentId: string) => {
    const placed = placedIn.get(studentId);
    return !!placed && (!!consentOf(state, placed, studentId) || state.teams.find(team => team.id === placed)?.collectionStatus !== "inactive");
  };
  const queued = state.students.filter(student => pending[student.id]);
  const unplaced = state.students.filter(student => pending[student.id] === OUT || !placedIn.has(student.id) && !pending[student.id]).length;
  // Clicking with `teamId` chosen: its own student leaves (or stays, if already leaving), any other joins it (or not).
  const place = (studentId: string, teamId: string, toggle = true) => {
    const placed = placedIn.get(studentId);
    if (placed === teamId && locked(studentId)) return;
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

  if (!state.teams.length) return <p>팀을 등록하면 학생을 팀에 배치할 수 있습니다.</p>;
  return (
    <div className="setup-placement">
      <div className="setup-assign-bar" role="group" aria-label="배치할 팀">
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
      </div>
      <p className="field-help" role="status">{active
        ? `${teamName(active)} 선택됨: 팀 없는 학생은 넣고, 다른 팀 학생은 ${teamName(active)}으로 옮기고, ${teamName(active)} 학생은 뺍니다. 다시 누르면 취소, 끝나면 저장. 동의 기록이 있는 학생은 옮길 수만 있고 뺄 수는 없습니다(동의는 함께 옮겨집니다).`
        : `팀을 누른 뒤 학생 이름을 누르거나, 학생 이름을 팀으로 끌어다 놓으세요.${unplaced ? ` 아직 팀이 없는 학생 ${unplaced}명.` : ""}`}</p>
      <ul className="setup-student-grid" aria-label="학생 목록">
        {state.students.map(student => {
          const placed = placedIn.get(student.id), target = pending[student.id], stuck = locked(student.id);
          const team = target === OUT ? undefined : target ?? placed;
          const status = target === OUT ? `${teamName(placed!)}에서 빼기 · 저장 전`
            : target ? `${placed ? `${teamName(placed)} → ` : ""}${teamName(target)} · 저장 전`
            : placed ? `${teamName(placed)}${stuck ? " · 동의 기록" : ""}` : "팀 없음";
          return <li key={student.id}>
            <button type="button" className="setup-student-chip" style={team ? teamColor(state, team) : undefined}
              data-state={target ? "pending" : placed ? "placed" : "free"} aria-pressed={!!target}
              aria-label={`${student.displayName} (${status.replace(" · ", ", ")})`} disabled={disabled} draggable={!disabled}
              onDragStart={event => event.dataTransfer.setData("text/plain", student.id)}
              onClick={() => active ? place(student.id, active) : target && cancel(student.id)}>
              {student.displayName}<span>{status}</span>
            </button>
          </li>;
        })}
      </ul>
      <div className="setup-actions">
        {queued.length > 0 && <Button variant="secondary" disabled={disabled} onClick={() => setPending({})}>취소</Button>}
        <Button disabled={disabled || !queued.length} onClick={save}>저장{queued.length ? ` (${queued.length}명)` : ""}</Button>
      </div>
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
        <p className="field-help">팀 배치와 따로 해도 되고, 채널 초대 전에만 연결하면 됩니다. Slack ID·이름·닉네임이 한 명과만 맞으면 추천해 두었습니다. 추천은 저장되지 않으니 확인한 뒤 연결을 누르세요.</p>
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

const consentOf = (state: SetupState, teamId: string, studentId: string) => state.courseConsents.find(item => item.teamId === teamId && item.studentId === studentId);
const hasPaper = (state: SetupState, teamId: string, studentId: string) => {
  const consent = consentOf(state, teamId, studentId);
  return consent?.status === "granted" && consent.version === state.pilot?.consentVersion;
};

/** Consent steps of one placed student; consent and channel state come from the student's own team. */
function ParticipantSteps({ state, controller, disabled, team, student }: SetupProps & { team: Team; student: Student }) {
  const paper = hasPaper(state, team.id, student.id);
  const confirmed = paper && !!consentOf(state, team.id, student.id)?.studentConfirmedAt;
  const inChannel = !!state.courseMemberships.find(item => item.teamId === team.id)?.members.find(item => item.studentId === student.id)?.inChannel;
  return <>
    <div className="setup-participant-status">
      <Badge tone={paper ? "success" : "neutral"}>① 종이 동의</Badge>
      <Badge tone={confirmed ? "success" : "neutral"}>② 학생 재확인</Badge>
      <Badge tone={inChannel ? "success" : "neutral"}>③ 채널 참여</Badge>
    </div>
    <div className="setup-participant-work">
      {!paper ? <p className="field-help">동의서 받음 처리를 기다립니다.</p>
      : !confirmed ? <ConsentInvitation teamId={team.id} studentId={student.id} studentName={student.displayName} disabled={disabled} />
      : !inChannel && !state.courseMembers.find(member => member.studentId === student.id)?.slackUserId ? <p className="field-help">채널에 초대하려면 <WorkspaceLink className="text-link" href={`${workspaceHref("setup", state)}#slack-links-title`}>수업 관리</WorkspaceLink>에서 Slack 계정을 연결하세요.</p>
      : !inChannel ? <Button variant="secondary" disabled={disabled} onClick={() => void controller.mutate(`teams/${team.id}/invite`, inviteTeamResponseSchema, { studentId: student.id }, "POST", result => result.status === "manual_invite_required" ? "자동 초대가 불가능합니다. Slack 관리자가 해당 학생을 직접 초대하고 새로고침하세요." : result.status === "already_member" ? "이미 채널에 참여한 학생입니다." : "초대했습니다. 새로고침해 채널 참여를 확인하세요.")}>공식 채널 초대</Button>
      : <p className="form-notice">모든 단계를 마쳤습니다.</p>}
    </div>
  </>;
}

/** The three steps as boxes, each with how many placed students finished it; the first unfinished one is marked. */
function ConsentSteps({ state, placed }: { state: SetupState; placed: { team: Team; student: Student }[] }) {
  const paper = placed.filter(({ team, student }) => hasPaper(state, team.id, student.id));
  const confirmed = paper.filter(({ team, student }) => !!consentOf(state, team.id, student.id)?.studentConfirmedAt);
  const joined = placed.filter(({ team, student }) => !!state.courseMemberships.find(item => item.teamId === team.id)?.members.find(item => item.studentId === student.id)?.inChannel);
  const steps = [
    { title: "종이 동의 기록", help: "받은 동의서를 아래에서 한 번에 기록", done: paper.length },
    { title: "학생 재확인", help: "학생이 개인 QR로 동의를 다시 확인", done: confirmed.length },
    { title: "공식 채널 참여", help: "팀 Slack 채널에 초대", done: joined.length },
  ];
  const next = placed.length ? steps.findIndex(step => step.done < placed.length) : -1;
  return <ol className="setup-consent-steps">
    {steps.map((step, index) => {
      const complete = placed.length > 0 && step.done === placed.length;
      return <li key={step.title} data-state={complete ? "done" : index === next ? "next" : undefined} aria-current={index === next ? "step" : undefined}>
        <span className="setup-step-number" aria-hidden="true">{complete ? "✓" : index + 1}</span>
        <span><strong>{step.title}</strong><small>{step.help}</small></span>
        <span className="setup-step-progress">{complete ? "완료" : `${step.done}/${placed.length}명`}</span>
      </li>;
    })}
  </ol>;
}

/** Consent for every placed student of the course: paper consent is recorded for all at once, then each student confirms. */
function ConsentList({ state, controller, disabled, current }: SetupProps & { current: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const placed = state.teams.flatMap(team => state.students
    .filter(student => state.courseMembers.some(member => member.studentId === student.id && member.teamId === team.id))
    .map(student => ({ team, student })));
  const unplaced = state.students.filter(student => !state.courseMembers.some(member => member.studentId === student.id)).length;
  const waiting = placed.filter(({ team, student }) => !hasPaper(state, team.id, student.id));
  const record = () => void controller.recordConsents(waiting.map(({ team, student }) => ({ teamId: team.id, studentId: student.id }))).then(() => setConfirming(false));
  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="participants-title">
      <h2 id="participants-title" tabIndex={-1}>학생 <span className="setup-count">{placed.length}명</span></h2>
      <ConsentSteps state={state} placed={placed} />
      {waiting.length > 0 && (confirming
        ? <div className="setup-confirm" role="group" aria-label="동의서 받음 확인">
            <p>{waiting.length}명의 종이 동의서를 모두 받았나요? 기록하면 이 학생들의 ① 단계가 완료됩니다.</p>
            <div className="setup-actions">
              <Button variant="secondary" disabled={disabled} onClick={() => setConfirming(false)}>취소</Button>
              <Button disabled={disabled} onClick={record}>동의서 받음 기록</Button>
            </div>
          </div>
        : <div className="setup-actions">
            {!state.pilot?.policyApproved && <p className="field-help">수업 관리에서 승인된 동의서 버전을 먼저 저장하세요.</p>}
            <Button disabled={disabled || !state.pilot?.policyApproved} onClick={() => setConfirming(true)}>동의서 받음 일괄 처리 ({waiting.length}명)</Button>
          </div>)}
      {unplaced > 0 && <p className="field-help">팀에 배치되지 않은 학생 {unplaced}명은 <WorkspaceLink className="text-link" href={`${workspaceHref("setup", state)}#students-title`}>수업 관리</WorkspaceLink>에서 배치한 뒤 동의를 기록할 수 있습니다.</p>}
      {!state.students.length && !state.busy && <p>아직 학생이 없습니다. <WorkspaceLink className="text-link" href={`${workspaceHref("setup", state)}#students-title`}>수업 관리</WorkspaceLink>에서 학생을 추가하세요.</p>}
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

function Activation({ state, controller, disabled, team, now, current }: SetupProps & { team: Team; now: number; current: boolean }) {
  const reasons = activationReasons(state, now);
  return (
    <section className={taskClass(current)} aria-current={current ? "step" : undefined} aria-labelledby="activate-title">
      <div className="setup-task-heading">
        <h2 id="activate-title" tabIndex={-1}>수집 상태</h2>
        <p className="setup-status" role="status"><CollectionBadge status={state.collection?.collectionStatus} /></p>
      </div>
      <label className="setup-choice setup-activation-team">
        팀
        <select disabled={disabled} value={state.teamId} onChange={event => void controller.select(state.courseId, event.target.value)}>
          {state.teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {reasons.length > 0 && !state.busy && <ul className="setup-reasons">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      <div className="setup-actions">
        {state.collection?.collectionStatus !== "active" && <Button disabled={disabled || reasons.length > 0}
          onClick={() => void controller.mutate(`teams/${team.id}/activate`, activateTeamResponseSchema, {}, "POST", `${team.name} 수집을 시작했습니다.`)}>수집 활성화 요청</Button>}
        {state.collection?.collectionStatus === "active" && <Button variant="secondary" disabled={disabled}
          onClick={() => void controller.mutate(`teams/${team.id}/deactivate`, collectionStatusResponseSchema, {}, "POST", `${team.name} 수집을 중지했습니다.`)}>수집 중지</Button>}
      </div>
    </section>
  );
}

function Participants({ state, controller, disabled, now }: SetupProps & { now: number }) {
  const team = state.teams.find(item => item.id === state.teamId);
  const unfinished = state.students.some(student => {
    const member = state.courseMembers.find(item => item.studentId === student.id);
    if (!member) return false;
    const consent = consentOf(state, member.teamId, student.id);
    const inChannel = state.courseMemberships.find(item => item.teamId === member.teamId)?.members.find(item => item.studentId === student.id)?.inChannel;
    return !hasPaper(state, member.teamId, student.id) || !consent?.studentConfirmedAt || !inChannel;
  });
  const current = state.busy ? "" : unfinished ? "consent" : team && state.collection?.collectionStatus !== "active" ? "activate" : "";
  useArrival(current);
  return (
    <>
      <ConsentList state={state} controller={controller} disabled={disabled} current={current === "consent"} />
      {team && <Activation state={state} controller={controller} disabled={disabled} team={team} now={now} current={current === "activate"} />}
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
      {state.error && <p role="alert" className="form-error">{state.error} 변경 요청 중 오류가 났다면 다시 조회해 저장 여부를 확인하세요.</p>}
      {view === "setup" && !state.busy && !state.error && !state.courses.length && <section className="setup-task" aria-labelledby="first-course-title">
        <h2 id="first-course-title">첫 수업 만들기</h2>
        <p>수업을 만들면 Slack 연결, 수업 기간, 팀을 차례로 설정합니다.</p>
        <CourseCreateForm controller={controller} disabled={disabled} />
      </section>}
      {view === "setup" && <CourseSettings state={state} controller={controller} disabled={disabled} />}
      {view === "participants" && ownedCourse && <Participants key={courseId} state={state} controller={controller} disabled={disabled} now={now} />}
      {view === "inquiries" && ownedCourse && <ProfessorInquiries key={courseId} courseId={courseId} />}
      {view !== "setup" && !ownedCourse && !state.busy && !state.error && (
        <section className="setup-task">
          <h2>수업을 먼저 등록해 주세요</h2>
          <p>등록된 수업에서 학생 동의와 문의를 관리할 수 있습니다.</p>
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
