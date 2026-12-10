import { useEffect, useState, type SubmitEvent } from "react";
import { coursePilotResponseSchema, coursePilotSchema, type CoursePilotResponse } from "@teamplanet/contracts";
import { seoulDateTime, seoulInput } from "../lib/analysis-dashboard";
import type { SetupController } from "../lib/setup";
import { Button, TextField } from "./ui";

export function CoursePeriod({ pilot, courseId, controller, disabled }: {
  pilot: CoursePilotResponse | null;
  courseId: string;
  controller: SetupController;
  disabled: boolean;
}) {
  const [saved, setSaved] = useState(pilot);
  const [error, setError] = useState("");
  useEffect(() => { if (pilot) setSaved(pilot); }, [pilot]);
  if (!saved) return null;

  const start = saved.startsAt ? seoulInput(saved.startsAt) : "";
  const end = saved.endsAt ? seoulInput(saved.endsAt) : "";
  const savedVersion = saved.consentVersion ?? "";
  const consentField = <TextField name="consentVersion" label="종이 동의서 버전" required maxLength={100}
    defaultValue={savedVersion}
    hint="운영자가 전달한 승인 동의서에 적힌 버전을 그대로 입력하세요. 버전이 보이지 않으면 운영자에게 문의하세요." />;

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const from = String(values.get("startsAt") ?? "");
    const to = String(values.get("endsAt") ?? "");
    const startsAt = from === start ? saved?.startsAt : seoulDateTime(from);
    const endsAt = to === end ? saved?.endsAt : seoulDateTime(to);
    if (!startsAt || !endsAt || Date.parse(startsAt) >= Date.parse(endsAt) || Date.parse(endsAt) <= Date.now()) {
      setError("시작은 종료보다 앞서야 하며, 종료는 현재보다 늦어야 합니다.");
      return;
    }
    const parsed = coursePilotSchema.safeParse({ startsAt, endsAt, consentVersion: String(values.get("consentVersion") ?? "").trim() });
    if (!parsed.success) {
      setError("동의서에 적힌 버전과 수업 기간을 확인해 주세요.");
      return;
    }
    setError("");
    void controller.mutate(`courses/${courseId}/pilot`, coursePilotResponseSchema, parsed.data, "PUT", "수업 기간을 저장했습니다.");
  }

  return <div className="setup-subtask">
    <h3 id="course-period-title">수업 기간</h3>
    <p>수업의 시작과 종료를 한국 시각으로 선택하세요.</p>
    <form key={JSON.stringify([start, end, savedVersion])} className="setup-edit" aria-labelledby="course-period-title" onSubmit={save}>
      <fieldset disabled={disabled}>
        <div className="setup-fields">
          <TextField name="startsAt" label="시작 날짜와 시간" type="datetime-local" required defaultValue={start} />
          <TextField name="endsAt" label="종료 날짜와 시간" type="datetime-local" required defaultValue={end} />
        </div>
        {saved.policyApproved ? <details className="setup-policy-notes">
          <summary>동의서 버전 변경</summary>
          <p>버전을 변경하면 수집 중인 팀이 중지되며 학생 동의를 다시 확인해야 합니다.</p>
          {consentField}
        </details> : consentField}
        <Button type="submit">저장</Button>
      </fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  </div>;
}
