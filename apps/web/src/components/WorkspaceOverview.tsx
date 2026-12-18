import { useEffect, useState } from "react";
import { workspaceHref } from "../lib/setup";
import {
  courseStages, readWorkspaceOverview, WorkspaceOverviewSessionExpired,
  type OverviewCourse, type WorkspaceOverviewData,
} from "../lib/workspace-overview";
import { Button } from "./ui";
import { WorkspaceLink } from "./WorkspaceLink";

const endDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });
function formatEnd(iso: string) {
  const parts = endDate.formatToParts(new Date(iso));
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  return `${part("month")}.${part("day")} 종료`;
}

function CourseSteps({ stage }: { stage: number }) {
  return <ol className="overview-steps" aria-label={`진행 단계 ${stage + 1}/${courseStages.length}: ${courseStages[stage]}`}>
    {courseStages.map((name, index) => (
      <li key={name} className={index < stage ? "is-done" : index === stage ? "is-current" : undefined}
        aria-current={index === stage ? "step" : undefined}>
        <span className="overview-sr">{name}{index < stage ? " 완료" : ""}</span>
      </li>
    ))}
    <li className="overview-steps-label" aria-hidden="true">{courseStages[stage]}</li>
  </ol>;
}

function CourseCard({ course }: { course: OverviewCourse }) {
  const meta = [
    course.teamCount !== null && `${course.teamCount}팀`,
    course.studentCount !== null && `${course.studentCount}명`,
    course.endsAt && formatEnd(course.endsAt),
  ].filter(Boolean).join(" · ");
  const titleId = `overview-course-${course.id}`;
  const next = course.progress?.next;
  return <article className="overview-card" aria-labelledby={titleId}>
    <h2 id={titleId}>{course.name}</h2>
    {meta && <p className="overview-card-meta">{meta}</p>}
    {course.progress && <CourseSteps stage={course.progress.stage} />}
    <p className={next ? "overview-card-next" : "overview-card-next is-unknown"}>{next?.text ?? "수업 상태를 확인하지 못했어요. 잠시 뒤 새로 고쳐 주세요."}</p>
    <div className="overview-card-actions">
      {next && <WorkspaceLink className="ds-button ds-button-primary" href={workspaceHref(next.view, { courseId: course.id }) + (next.hash ?? "")}>
        {next.action} <span aria-hidden="true">→</span>
      </WorkspaceLink>}
      <WorkspaceLink className="overview-card-link" href={workspaceHref("setup", { courseId: course.id })}>수업 관리</WorkspaceLink>
    </div>
  </article>;
}

type Props = {
  scope: { courseId: string; teamId: string };
  onSignedOut(): void;
};

export default function WorkspaceOverview({ onSignedOut }: Props) {
  const [data, setData] = useState<WorkspaceOverviewData | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    let active = true;
    const timeout = setTimeout(() => request.abort(), 15_000);
    void readWorkspaceOverview(request.signal).then(snapshot => {
      if (active) setData(snapshot);
    }, error => {
      if (!active || !(error instanceof WorkspaceOverviewSessionExpired)) return;
      request.abort();
      onSignedOut();
    }).finally(() => clearTimeout(timeout));

    return () => {
      active = false;
      request.abort();
      clearTimeout(timeout);
    };
  }, [attempt, onSignedOut]);

  return <WorkspaceOverviewView data={data} onRetry={() => { setData(null); setAttempt(count => count + 1); }} />;
}

/** The home page for already-read data; null while it is loading. */
export function WorkspaceOverviewView({ data, onRetry }: { data: WorkspaceOverviewData | null; onRetry(): void }) {
  const courses = data?.courses;
  const newCourse = `${workspaceHref("setup")}#new-course`;

  return <div className="workspace-overview">
    <header className="overview-heading">
      <h1 id="workspace-title" tabIndex={-1}>내 수업</h1>
      {!!courses?.length && <WorkspaceLink className="overview-heading-link" href={newCourse}>+ 새 수업</WorkspaceLink>}
    </header>

    <div aria-live="polite" aria-busy={data === null}>
      {data === null && <p className="overview-status">수업을 불러오는 중이에요</p>}
      {data && courses === null && <div className="overview-status">
        <p>수업 목록을 불러오지 못했어요</p>
        <Button variant="secondary" onClick={onRetry}>다시 시도</Button>
      </div>}
      {/* Before the first course, Slack comes first: courses create their teams' channels in it. */}
      {courses && !courses.length && data?.slackStatus && data.slackStatus !== "connected" && <div className="overview-first-step">
        <p>먼저 Slack 워크스페이스를 연결해 주세요</p>
        <WorkspaceLink className="ds-button ds-button-primary" href={workspaceHref("setup") + "#slack-setup-title"}>Slack 연결하기</WorkspaceLink>
      </div>}
      {courses && <div className="overview-grid">
        {courses.map(course => <CourseCard key={course.id} course={course} />)}
        <WorkspaceLink className="overview-new" href={newCourse}>{courses.length ? "+ 새 수업 만들기" : "+ 첫 수업 만들기"}</WorkspaceLink>
      </div>}
    </div>
  </div>;
}
