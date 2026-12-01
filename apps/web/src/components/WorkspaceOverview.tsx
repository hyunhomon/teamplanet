import { useEffect, useState } from "react";
import { Button } from "@baro/ui";
import { workspaceHref } from "../lib/setup";
import { readWorkspaceOverview, WorkspaceOverviewSessionExpired, type WorkspaceOverviewMetrics } from "../lib/workspace-overview";

const operations = [
  { view: "setup", title: "수업 설정", description: "수업과 팀을 등록하고 공식 Slack 채널을 연결합니다." },
  { view: "participants", title: "학생 동의", description: "학생을 등록하고 개인 QR로 동의를 재확인합니다." },
  { view: "inquiries", title: "학생 문의", description: "접수된 문의를 읽고 답변합니다." },
] as const;

const connectionLabels = {
  connected: "연결됨",
  not_connected: "미연결",
  insufficient_scope: "권한 부족",
  revoked: "접근 해제",
} as const;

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
  const fallback = pending ? "확인 중" : "확인 불가";

  return <div className="workspace-overview">
    <header className="overview-heading">
      <div>
        <h1 id="workspace-title">교수 워크스페이스</h1>
        <p>수업 운영 상태를 확인하고 필요한 업무로 이동하세요.</p>
      </div>
      <div className="overview-actions">
        <Button variant="secondary" disabled={pending} onClick={() => { setMetrics(null); setAttempt(count => count + 1); }}>새로고침</Button>
        <a className="button primary" href={workspaceHref("analysis", scope)}>
          팀 대화 분석하기 <span aria-hidden="true">→</span>
        </a>
      </div>
    </header>

    <dl className="overview-metrics" aria-label="수업 운영 상태" aria-busy={pending} aria-live="polite">
      <div><dt>수업 수</dt><dd>{metrics?.courseCount ?? fallback}</dd></div>
      <div><dt>팀 수</dt><dd>{metrics?.teamCount ?? fallback}</dd></div>
      <div><dt>Slack 연결</dt><dd data-connected={metrics?.slackStatus === "connected"}>{metrics?.slackStatus ? connectionLabels[metrics.slackStatus] : fallback}</dd></div>
    </dl>

    <section className="overview-operations" aria-labelledby="overview-operations-title">
      <h2 id="overview-operations-title">지금 할 일</h2>
      <ul role="list">
        {operations.map(({ view, title, description }) => <li key={view}>
          <a className="overview-operation" href={workspaceHref(view, scope)}>
            <span><strong>{title}</strong><span>{description}</span></span>
            <span className="overview-arrow" aria-hidden="true">→</span>
          </a>
        </li>)}
      </ul>
    </section>
  </div>;
}
