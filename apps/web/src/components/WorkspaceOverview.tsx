import { useEffect, useState } from "react";
import { workspaceHref, type WorkspaceView } from "../lib/setup";
import { readWorkspaceOverview, WorkspaceOverviewSessionExpired, type WorkspaceOverviewMetrics } from "../lib/workspace-overview";
import { Button } from "./ui";
import { WorkspaceLink } from "./WorkspaceLink";
import { SlackConnectionBadge } from "./SlackConnectionBadge";

type OverviewStep = {
  title: string;
  description: string;
  action: string;
  view: WorkspaceView;
  hash?: string;
};

function nextOverviewStep({ slackStatus, courseCount, teamCount }: WorkspaceOverviewMetrics): OverviewStep | null {
  if (slackStatus === "not_connected") return {
    title: "Slack을 연결해 수업을 준비하세요",
    description: "수업에 사용할 워크스페이스를 연결하면 팀의 공식 채널을 지정할 수 있어요.",
    action: "Slack 연결하기",
    view: "setup",
    hash: "#slack-setup-title",
  };
  if (slackStatus === "insufficient_scope" || slackStatus === "revoked") return {
    title: "Slack 연결을 확인해 주세요",
    description: "연결 상태와 필요한 권한을 수업 관리에서 확인할 수 있어요.",
    action: "Slack 연결 확인하기",
    view: "setup",
    hash: "#slack-setup-title",
  };
  if (courseCount === 0) return {
    title: "첫 수업을 만들어 보세요",
    description: "수업을 만들고 기간과 팀을 등록하세요.",
    action: "수업 만들기",
    view: "setup",
    hash: "#course-setup-title",
  };
  if (courseCount !== null && teamCount === 0) return {
    title: "팀의 공식 채널을 등록하세요",
    description: "팀과 채널을 지정하고 학생 동의를 확인해 수집을 준비하세요.",
    action: "팀과 채널 등록하기",
    view: "setup",
    hash: "#team-setup-title",
  };
  if (slackStatus !== "connected" || courseCount === null || teamCount === null) return null;
  return {
    title: "팀 대화를 살펴보세요",
    description: "팀별 대화 분석을 실행하거나 이전 결과를 검토하세요.",
    action: "팀 분석 열기",
    view: "analysis",
  };
}

type Props = {
  scope: { courseId: string; teamId: string };
  onSignedOut(): void;
};

export default function WorkspaceOverview({ scope, onSignedOut }: Props) {
  const [metrics, setMetrics] = useState<WorkspaceOverviewMetrics | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    let active = true;
    const timeout = setTimeout(() => request.abort(), 15_000);
    void readWorkspaceOverview(request.signal).then(snapshot => {
      if (active) setMetrics(snapshot);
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

  const pending = metrics === null;
  const fallback = pending ? "—" : "확인 불가";
  const nextStep = metrics && nextOverviewStep(metrics);
  const refresh = () => { setMetrics(null); setAttempt(count => count + 1); };

  return <div className="workspace-overview">
    <header className="workspace-heading">
      <h1 id="workspace-title" tabIndex={-1}>교수 워크스페이스</h1>
    </header>

    {!pending && <section className="overview-next" aria-labelledby="overview-next-title">
      <div aria-live="polite">
        <h2 id="overview-next-title">{nextStep?.title ?? "수업 현황을 확인하지 못했어요"}</h2>
        {nextStep && <p>{nextStep.description}</p>}
      </div>
      {nextStep && <WorkspaceLink className="ds-button ds-button-primary" href={workspaceHref(nextStep.view, scope) + (nextStep.hash ?? "")}>
        {nextStep.action} <span aria-hidden="true">→</span>
      </WorkspaceLink>}
    </section>}

    <section className="overview-status" aria-labelledby="overview-status-title">
      <header className="overview-status-heading">
        <h2 id="overview-status-title">수업 현황</h2>
        {metrics?.courseCount === null && <Button variant="ghost" onClick={refresh}>다시 시도</Button>}
      </header>
      <dl className="overview-metrics" aria-busy={pending}>
        <div><dt>수업 수</dt><dd>{metrics?.courseCount ?? fallback}</dd></div>
        <div><dt>팀 수</dt><dd>{metrics?.teamCount ?? fallback}</dd></div>
        <div><dt>Slack 연결</dt><dd>{metrics?.slackStatus ? <SlackConnectionBadge status={metrics.slackStatus} /> : fallback}</dd></div>
      </dl>
      {!!metrics?.courses.length && <ul className="overview-courses" aria-label="수업">
        {metrics.courses.map(course => <li key={course.id}>
          <WorkspaceLink className="overview-course" href={workspaceHref("setup", { courseId: course.id })}>
            <strong>{course.name}</strong>
            {course.teamCount !== null && <span>팀 {course.teamCount}개</span>}
            <span aria-hidden="true">→</span>
          </WorkspaceLink>
        </li>)}
      </ul>}
    </section>
  </div>;
}
