import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { sessionResponseSchema } from "@teamplanet/contracts";
import BrandLink from "./BrandLink";
import "../styles/public.css";

export default function LandingPage() {
  // The professor session is an HttpOnly cookie, so ask the server who is signed in instead of reading it.
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/v1/auth/me", { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } })
      .then(async response => {
        const session = sessionResponseSchema.safeParse(response.ok ? await response.json() : null);
        if (session.success && Date.parse(session.data.expiresAt) > Date.now()) setEmail(session.data.professor.email);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return <div className="public-home">
    <a className="skip-link" href="#main-content">본문으로 이동</a>
    <header className="public-masthead">
      <div className="public-frame public-masthead-inner">
        <BrandLink />
        {email && <p className="public-session"><span aria-hidden="true">●</span> {email} 로그인됨</p>}
      </div>
    </header>
    <main className="public-frame" id="main-content" tabIndex={-1}>
      <section className="public-hero" aria-labelledby="public-title">
        <h1 id="public-title">팀 프로젝트에서 <span>협업의 근거를 찾으세요</span></h1>
        <p>전원이 동의한 공식 Slack 채널의 대화를 살펴보고, 원문 근거를 바탕으로 학생에게 피드백을 전하세요.</p>
        {email
          ? <Link to="/workspace" className="button primary public-cta">교수 워크스페이스로 이동 <span aria-hidden="true">→</span></Link>
          : <Link to="/login" className="button primary public-cta">교수 로그인 <span aria-hidden="true">→</span></Link>}
      </section>
    </main>
    <footer className="public-frame public-student-access" id="student-access" aria-labelledby="student-access-title">
      <h2 id="student-access-title">학생 이용 안내</h2>
      <p>담당 교수가 전달한 개인 QR 또는 링크에서 동의서를 재확인한 뒤 본인 문의를 이용할 수 있어요.</p>
    </footer>
  </div>;
}
