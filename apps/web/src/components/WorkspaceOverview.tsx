import { workspaceHref } from "../lib/setup";

const operations = [
  { view: "setup", title: "수업 설정", description: "수업과 팀을 등록하고 공식 Slack 채널을 연결합니다." },
  { view: "participants", title: "학생 동의", description: "학생을 등록하고 개인 QR로 동의를 재확인합니다." },
  { view: "inquiries", title: "학생 문의", description: "접수된 문의를 읽고 답변합니다." },
] as const;

export default function WorkspaceOverview({ scope }: { scope: { courseId: string; teamId: string } }) {
  return <div className="workspace-overview">
    <section className="overview-primary" aria-labelledby="overview-analysis-title">
      <div className="overview-primary-text">
        <h2 id="overview-analysis-title">팀 대화 분석</h2>
        <p>분석 기간을 지정하고 팀 대화의 원문 근거를 확인하세요.</p>
      </div>
      <a className="button primary" href={workspaceHref("analysis", scope)}>
        팀 대화 분석하기 <span aria-hidden="true">→</span>
      </a>
    </section>
    <section className="overview-operations" aria-labelledby="overview-operations-title">
      <h2 id="overview-operations-title">수업 운영</h2>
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
