import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { professorPasswordMaxLength, professorPasswordMinLength, type PasswordSetupPurpose } from "@teamplanet/contracts";
import type { AuthController, AuthState } from "../lib/auth";
import { Button, Input } from "./ui";
import { WorkspaceLink } from "./WorkspaceLink";

export const secondsUntil = (at: number, now: number) => Math.max(0, Math.ceil((at - now) / 1000));

type Props = {
  controller: AuthController;
  state: AuthState;
  purpose: PasswordSetupPurpose | null;
  destination: string;
  onPasswordSaved(): void;
};

export default function ProfessorAuthForm({ controller, state, purpose, destination, onPasswordSaved }: Props) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const codeStep = purpose !== null && state.phase === "code";
  const passwordStep = purpose !== null && state.phase === "password";
  const busy = state.pending !== null;
  const retrySeconds = secondsUntil(state.retryAt, state.now);
  const loginRetrySeconds = secondsUntil(state.loginRetryAt, state.now);
  const resendSeconds = secondsUntil(Math.max(state.retryAt, Date.parse(state.challenge?.resendAvailableAt ?? "") || 0), state.now);
  const expiresSeconds = secondsUntil(Date.parse(state.challenge?.expiresAt ?? "") || 0, state.now);
  const expiredCode = state.expiredCode || expiresSeconds === 0;
  const expiredSetup = state.passwordSetupExpiresAt <= state.now;
  const title = purpose === "signup" ? "교수 회원가입" : purpose === "reset" ? "비밀번호 재설정" : "교수 로그인";

  useEffect(() => {
    if (codeStep) codeInput.current?.focus({ preventScroll: true });
    else if (passwordStep) passwordInput.current?.focus({ preventScroll: true });
    else emailInput.current?.focus({ preventScroll: true });
  }, [codeStep, passwordStep]);

  const requestOrLogin = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (purpose) void controller.requestCode(email);
    else void controller.login(email, String(new FormData(event.currentTarget).get("password") ?? ""));
  };
  const verifyCode = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!purpose) return;
    await controller.verifyCode(code, purpose);
    setCode("");
    codeInput.current?.focus({ preventScroll: true });
  };
  const savePassword = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (await controller.savePassword(String(data.get("password") ?? ""), String(data.get("confirmation") ?? ""))) {
      onPasswordSaved();
    }
  };
  const backToEmail = () => {
    setCode("");
    controller.changeEmail();
  };

  return <section className="auth-card" aria-labelledby="login-title">
    <h1 id="login-title">{title}</h1>
    {purpose && <h2 id="auth-step-title" className="auth-step-title">{passwordStep ? "비밀번호 설정" : "이메일 인증"}</h2>}
    {codeStep && <p className="auth-description"><strong>{state.email}</strong>의 인증 코드 6자리를 입력해 주세요.</p>}
    {passwordStep && <p className="auth-description">이메일 인증을 마쳤습니다. 로그인에 사용할 새 비밀번호를 입력해 주세요.</p>}
    {state.notice && <p className="form-notice" role="status">{state.notice}</p>}
    {state.error && <p id="auth-error" className="form-error" role="alert">{state.error}</p>}
    {passwordStep ? (
      expiredSetup ? <>
        <p className="form-error" role="alert">비밀번호 설정 시간이 지났습니다. 이메일을 다시 인증해 주세요.</p>
        <Button onClick={backToEmail}>이메일 다시 인증하기</Button>
      </> : <form onSubmit={savePassword} aria-busy={busy} aria-labelledby="auth-step-title">
        <input type="hidden" name="email" autoComplete="username" value={state.email} />
        <label htmlFor="new-password">새 비밀번호</label>
        <Input ref={passwordInput} id="new-password" name="password" type="password" autoComplete="new-password"
          minLength={professorPasswordMinLength} maxLength={professorPasswordMaxLength}
          required readOnly={busy} aria-describedby="password-help" />
        <p id="password-help" className="field-help">{professorPasswordMinLength}자 이상 입력해 주세요.</p>
        <label htmlFor="password-confirmation">비밀번호 확인</label>
        <Input id="password-confirmation" name="confirmation" type="password" autoComplete="new-password"
          minLength={professorPasswordMinLength} maxLength={professorPasswordMaxLength} required readOnly={busy}
          aria-describedby={state.error ? "auth-error" : undefined} />
        <Button type="submit" disabled={busy}>
          {busy ? "저장 중…" : purpose === "signup" ? "가입 완료" : "비밀번호 저장"}
        </Button>
      </form>
    ) : codeStep ? <>
      <form onSubmit={verifyCode} aria-busy={busy} aria-labelledby="auth-step-title">
        <label htmlFor="otp">인증 코드 6자리</label>
        <Input ref={codeInput} className="otp-input" id="otp" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" minLength={6} maxLength={6} required value={code}
          onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ""))} readOnly={busy || expiredCode}
          aria-describedby={`code-help${state.error ? " auth-error" : ""}`} />
        <p id="code-help" className="field-help">{expiredCode ? "인증 코드가 만료되었습니다. 새 코드를 요청해 주세요."
          : `유효 시간 ${Math.floor(expiresSeconds / 60)}분 ${expiresSeconds % 60}초`}</p>
        <Button type="submit" disabled={busy || expiredCode || retrySeconds > 0}>
          {state.pending === "verify" ? "인증 코드 확인 중…" : retrySeconds > 0 ? `${retrySeconds}초 후 확인 가능` : "인증 코드 확인"}
        </Button>
      </form>
      <div className="auth-actions">
        <Button variant="secondary" disabled={busy || resendSeconds > 0} onClick={() => { setCode(""); void controller.requestCode(state.email); }}>
          {state.pending === "request" ? "인증 코드 요청 중…" : resendSeconds > 0 ? `${resendSeconds}초 후 재전송` : "인증 코드 재전송"}
        </Button>
        <button className="text-button" type="button" disabled={busy} onClick={backToEmail}>다른 이메일 사용</button>
      </div>
    </> : <form onSubmit={requestOrLogin} aria-busy={busy} aria-labelledby={purpose ? "auth-step-title" : "login-title"}>
      <label htmlFor="email">이메일</label>
      <Input ref={emailInput} id="email" name="email" type="email" autoComplete={purpose ? "email" : "username"}
        maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} readOnly={busy}
        aria-describedby={state.error ? "auth-error" : undefined} />
      {purpose ? <Button type="submit" disabled={busy || retrySeconds > 0}>
        {busy ? "인증 코드 요청 중…" : retrySeconds > 0 ? `${retrySeconds}초 후 요청 가능` : "인증 코드 받기"}
      </Button> : <>
        <label htmlFor="password">비밀번호</label>
        <Input id="password" name="password" type="password" autoComplete="current-password"
          maxLength={professorPasswordMaxLength} required readOnly={busy} />
        <Button type="submit" disabled={busy || loginRetrySeconds > 0}>
          {busy ? "로그인 중…" : loginRetrySeconds > 0 ? `${loginRetrySeconds}초 후 다시 시도` : "로그인"}
        </Button>
      </>}
    </form>}
    <div className="auth-actions auth-footnote">
      {purpose ? <WorkspaceLink className="text-button" href={`/login${destination}`}>로그인으로 돌아가기</WorkspaceLink> : <>
        <WorkspaceLink className="text-button" href={`/signup${destination}`}>교수 회원가입</WorkspaceLink>
        <WorkspaceLink className="text-button" href={`/password-reset${destination}`}>비밀번호 재설정</WorkspaceLink>
      </>}
    </div>
  </section>;
}
