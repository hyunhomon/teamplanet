# API Contract

## 수업별 선택 역량 — #9

`GET /v1/courses/:courseId/rubric`은 `{courseId, selection, updatedAt}`를 반환한다. 설정 전에는 `selection`과 `updatedAt` 모두 null이며 네 역량을 자동 선택하지 않는다. `PUT` 요청은 기존 `rubricSelectionSchema`의 `{rubricVersion:"communication-v1", selectedCompetencies:[...]}`이고, 명시적인 1~4개·중복 없음·알려진 역량만 허용한다. 성공 응답은 `courseRubricResponseSchema`다.

#105: 선택적 `customCompetencies:[{key:"custom_xxxxxxxx", label(1~30자)}]`(최대 4개)를 함께 보낼 수 있다. 정의된 사용자 역량 key는 모두 `selectedCompetencies`에 있어야 하고 그 반대도 같다. 선택 합계는 기존과 같이 1~4개다(`selected_competencies_json` CHECK). 저장은 기존 `selected_competencies_json` 배열에 고정 key는 문자열, 사용자 역량은 정의 객체로 선택 순서대로 넣으므로 migration이 없다. 기존 문자열 배열 행은 그대로 읽힌다(`parseStoredRubricSelection`). 학생 리포트 카드에는 표시용 `label`이 추가된다.

교수 세션·동일 Origin·수업 소유권 검사를 적용한다. 다른 교수의 수업과 없는 수업은 같은 404다. 저장과 `course.rubric_set` 감사 기록을 원자적 batch로 처리하고, 거부된 읽기/쓰기도 대상 ID와 행위자만 감사한다. 설정은 migration `0011_course_rubric_settings.sql`의 별도 테이블에 보관하며 기존 동의 이력·원문·run/평가/교수 확정본을 수정하지 않는다. 저장값이 손상되면 자동 기본값을 만들지 않고 오류로 처리한다.

이 설정은 수집 동의가 아니며 수집 gate를 대체하지 않는다. #16은 새 run 생성 시 선택과 버전을 snapshot으로 고정해야 한다. 현재 설정 변경이 과거 run의 선택 범위를 바꿔서는 안 된다. 분석 실행·데이터 품질·권한 검증은 각각의 후속 API에서 수행한다.

이슈 #1의 개발 계약이다. Base는 동일 origin의 `/v1`, JSON 요청·응답은 `application/json`이다. 성공 응답은 아래 표의 객체를 직접 반환하고 실패만 `{error: ...}`로 감싼다. 인증은 #2, 세션 가드·소유권·감사 로그와 `POST/GET /courses`, `GET /teams/:teamId`는 #3, Slack 설치·연결 상태는 #6, 학생·팀 채널·멤버 매핑·초대는 #7, 동의 gate·활성화는 #8, Slack Events 수신은 #11, History·Replies 보정(Queue job)은 #12에서 구현했다. 세션 없는 요청은 미구현 경로도 401이고, 로그인 상태의 미구현 경로는 404다. `/health`는 기존 서비스 상태 응답을 유지한다.

## 공유 코드와 사용법

- `packages/contracts/src/api.ts`: 인증·소유권·팀·동의 Zod 스키마, 추론 타입, 오류 코드/HTTP 상태.
- `packages/contracts/src/validation.ts`: 기간 및 기존 평가 형태의 최소 검증. 분석 단계 상세 schema는 #16에서 확장한다.
- `packages/contracts/src/fixtures.ts`: 교수 A/B와 각 수업·팀·학생, 인증/팀/동의 성공·실패 및 무효 입력. 전부 합성 데이터이며 `.invalid` 이메일은 발송용이 아니다.
- `packages/db/src/schema.ts`, `packages/db/migrations/0002_majestic_wolf_cub.sql`: 소유권·Slack 학생 매핑과 추가 마이그레이션.

```ts
// #2 API: JSON 파싱 실패와 safeParse 실패는 VALIDATION_ERROR/400.
import { otpRequestSchema, sessionResponseSchema, apiErrorSchema } from "@teamplanet/contracts";
import { auth, failures, teams, professors } from "@teamplanet/contracts/fixtures";

const input = otpRequestSchema.safeParse({ email: "PROFESSOR-A@example.invalid" });
if (input.success) console.log(input.data.email); // 소문자로 정규화된 합성 이메일

// #4 UI mock: HTTP 202 -> auth.accepted, HTTP 200 -> auth.session.
sessionResponseSchema.parse(auth.session);
apiErrorSchema.parse(failures.expiredOtp.body);
// failures.emailUnavailable / rateLimited / signedOut도 status와 body를 함께 제공.
// 교수 A의 타 교수 팀 ID 바꿔치기: teams[1], professors[0], failures.otherProfessorTeam.
```

UI는 `response.ok`를 확인하고 성공 schema 또는 `apiErrorSchema`로 파싱한다. fixture 시각은 고정 값이므로 mock 시계를 맞추거나 복사본의 시각을 바꾼다. fixture의 만료/재전송/세션 수명은 운영 기본값이 아니다. 개발/테스트에서만 명시적으로 사용하고 production의 성공 대체 응답으로 연결하지 않는다.

외부 입력은 `unknown`에서 시작하여 공유 스키마의 `safeParse`로 검증한다. 객체는 모두 strict이므로 알 수 없는 필드를 거부한다. 경로 파라미터도 `teamParamsSchema`, `courseParamsSchema`, `teamStudentParamsSchema`로 검증한다. malformed JSON/필수 필드 누락/잘못된 ID는 400이다. schema 통과는 형식 확인이며 DB 존재·교수 소유권·실제 Slack 채널 종류·현재 동의를 보장하지 않는다.

## ID·날짜·필드 규칙

| 항목 | 규칙 |
|---|---|
| 내부 ID | `<resource>_<소문자 UUIDv4>`; resource는 `prof`, `course`, `team`, `student`, `workspace`, `challenge`, `request`, `evidence` |
| 예시 | `team_00000000-0000-4000-8000-000000000001`; 서버의 `crypto.randomUUID()`로 생성 |
| Slack ID | 내부 ID와 구분. team은 `T`, user는 `U`/`W`, 공식 공개 channel은 `C`로 시작하는 대문자 영숫자 ID(접두사 이후 8자 이상). DM ID 거부. 채널 적격성은 서버가 Slack 응답으로 추가 검증 |
| 시각 | UTC ISO 8601 밀리초 정밀도 `2026-10-26T00:00:00.000Z`; offset/날짜만/존재하지 않는 날짜 거부 |
| DB 시각 | `integer` epoch milliseconds; Drizzle `timestamp_ms`는 `Date`, API에서는 `toISOString()` |
| 분석 기간 | `[from, to)`, `from < to`; 비용에 따른 기간 상한·입력 절단 없음 |
| Slack message ts | Slack 원문 문자열 그대로 보존. JS 부동소수점 수나 API ISO 날짜로 대체하지 않음 |
| 이메일 | 유효한 이메일, 최대 254자, 소문자 정규화. 앞뒤 공백 거부. DB도 소문자·공백 제거 상태만 허용 |
| 이름 | trim 후 1–200자. 팀 이름은 Slack 채널 slug와 별개 |
| 동의서 버전 | trim 후 1–100자의 불투명 식별자. 승인된 버전인지 #5/#8에서 확인 |

기존 DB의 예전 ID와 NULL 소유권은 보존한다. 신규 API는 위 ID 규칙만 사용한다. 레거시를 공개 API에 노출하려면 별도의 검토된 ID/소유권 이관이 필요하다.

## 소유권과 Slack 학생 매핑

`professors → courses → teams`가 소유권 경로다. 수업은 교수 한 명에게 속하고 팀은 수업 한 개와 계정에서 사용할 수 있는 Slack workspace에 속한다. 학생은 `students.course_id`로 수업에 속한다. 같은 사람이 여러 수업에 참여하면 별도 student ID를 사용한다. 교수 ID는 세션에서만 결정하며 생성 요청은 `professorId`를 받지 않는다.

`slack_users(workspace_id, slack_user_id)`가 Slack 계정이다. `student_slack_mappings`는 student당 한 계정을 연결하며 한 수업 안에서 같은 Slack 계정을 여러 student로 연결할 수 없다. 같은 Slack 계정이 다른 수업의 student에 연결되는 것은 가능하다. `team_members`의 복합 FK는 팀·학생의 수업과 workspace가 일치하게 한다. 표시 이름/이메일로 소유권을 추론하지 않는다. 매핑은 실제 채널 멤버십 검증 증빙을 대신하지 않는다.

Slack workspace 및 설치 계정은 각각 하나의 설치에 연결된다. 팀 이름은 workspace별로 고유하다. 원문 참조는 채널 ID와 시각을 키로 사용하므로 같은 채널 ID는 서비스 전체에서 한 팀에만 등록할 수 있다. 이름은 SQLite 기본의 대소문자 구분을 따르며 Slack slug 정규화는 #7에서 처리한다. 팀의 workspace 참조는 INSERT/UPDATE 및 workspace DELETE/ID UPDATE 트리거로 보호한다. 수업·학생·매핑·멤버 FK는 삭제를 cascade하지 않는다.

서버는 **쓰기 전에** 세션 교수 ID를 넣어 조인한다. 다음은 #3의 조회 형태이며 미들웨어 자체는 이번 변경에 포함하지 않는다.

```sql
SELECT t.* FROM teams t JOIN courses c ON c.id = t.course_id
WHERE t.id = :team_id AND c.professor_id = :session_professor_id;

SELECT s.* FROM students s JOIN courses c ON c.id = s.course_id
WHERE s.id = :student_id AND c.professor_id = :session_professor_id;
```

멤버/동의 변경은 팀과 학생이 같은 수업·workspace인지 및 실제 참가자인지도 확인한다. run/evidence/assessment는 팀을 통해 같은 소유권 조인을 적용한다. 기존 분석·동의 ID에는 신규 FK를 소급 적용하지 않는다. DB 제약이 세션 권한 검사나 동의 gate를 대신하지 않는다.

미인증/만료 세션은 401, 자기 소유가 아닌 리소스와 없는 리소스는 같은 404다. 403은 Origin/CSRF 등 리소스 존재 여부와 관계없는 거부에 쓴다. 목록은 세션 교수 소유 데이터만 반환한다. Slack OAuth callback의 state 검증은 #6, Events 서명 인증은 #11에서 구현한다.

### 서버 가드 — #3 (`apps/api/src/guard.ts`)

요청은 다음 순서로 거부된다. 앞 단계에서 막히면 뒤 단계와 핸들러, DB 쓰기는 실행되지 않는다.

1. GET/HEAD/OPTIONS 외 요청의 `Origin`이 요청 URL origin과 다르면 403 `FORBIDDEN`.
2. 기본 거부: `/v1/health`와 `/v1/auth/*`를 뺀 모든 `/v1` 경로는 유효한 세션이 없으면 401 `UNAUTHENTICATED`. 세션 교수는 `context.get("professor")`로만 얻는다.
3. 경로 ID 형식이 틀리면 400 `VALIDATION_ERROR`.
4. `owned(context, kind, id)`가 null이면 404 `NOT_FOUND`. `kind`는 `course | team | student | run | evidence`이며 모두 `courses.professor_id = 세션 교수`까지 조인한다. assessment는 run 소유권으로 확인한다.

Slack OAuth callback은 GET이라 1단계 대상이 아니고, 2단계 예외에 추가해 자체 state 검증을 한다(#6). Events(#11)는 서명으로 인증하므로 1·2단계 예외에 추가했다. 예외 경로도 학생 데이터 접근 전에 자체 검증을 통과해야 한다. `/v1/health`는 학생·교수 데이터를 반환하지 않는다.

감사 로그는 `audit_events`(`actor_professor_id, action, target_type, target_id, result, recorded_at`)다. `audit(context, event, now)`는 INSERT 문을 반환하므로 감사 대상 쓰기와 `DB.batch`로 원자적으로 묶거나 단독 `.run()` 한다. 열은 ID와 열거값뿐이며 본문·요약·이름·OTP·토큰을 넣을 자리가 없다. `result`는 `succeeded | denied`이며 남의 리소스 조회 시도도 `denied`로 남는다. 동의 변경(#8)·데이터 열람(#22)·평가 확정(#23)은 `AuditAction`에 값을 추가해 같은 방식으로 기록한다. 보관 만료 정리는 #14 범위다.

```ts
routes.get("/teams/:teamId", async context => {
  const team = await owned<TeamRow>(context, "team", teamId);       // 세션 교수 소유만
  await audit(context, { action: "team.read", targetType: "team", targetId: teamId, result: team ? "succeeded" : "denied" }, now).run();
  if (!team) return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
  ...
});
```

## 인증 계약 — #2와 #4의 시작점

| Method / Path | 요청 schema / JSON | 성공 status / 응답 schema |
|---|---|---|
| POST `/auth/otp/request` | `otpRequestSchema`: `{email}` | 202 / `otpRequestResponseSchema`: `{challengeId, expiresAt, resendAvailableAt}` |
| POST `/auth/otp/verify` | `otpVerifySchema`: `{challengeId, code}` | 200 / `sessionResponseSchema`: `{professor, expiresAt}` + 세션 쿠키 |
| POST `/auth/password/verify-code` | `passwordOtpVerifySchema`: `{challengeId, code, purpose}` | 200 / `passwordOtpVerifyResponseSchema`: `{setupToken, expiresAt}` |
| POST `/auth/password/setup` | `passwordSetupSchema`: `{setupToken, password}` | 200 / `passwordSetupResponseSchema`: `{passwordSet:true}` |
| POST `/auth/password/login` | `passwordLoginSchema`: `{email, password}` | 200 / `sessionResponseSchema` + 세션 쿠키 |
| GET `/auth/me` | body 없음 | 200 / `sessionResponseSchema` |
| POST `/auth/logout` | body 없음 | 200 / `logoutResponseSchema`: `{loggedOut:true}` + 쿠키 만료 |

`code`는 앞자리 0을 보존하는 6자리 문자열이다. `Professor`는 `{id, email, createdAt}`이며 세션 토큰·OTP는 응답 본문에 넣지 않는다. 세션 쿠키는 `__Host-teamplanet_session`, `HttpOnly; Secure; SameSite=Lax; Path=/`, Domain 없음이다. 로컬 HTTP 쿠키 운용은 #2에서 명시적으로 분리하며 production 플래그를 약화하지 않는다. 브라우저는 같은 origin `/v1`과 `credentials: "same-origin"`을 쓴다. 변경 요청은 서버의 Origin/CSRF 검사를 통과해야 한다. 만료·회전·서버 세션 무효화·저장소는 #2 구현 범위다. 로그아웃은 반복 호출에도 200, 로그인하지 않은 `/auth/me`는 `UNAUTHENTICATED`/401이다. 인증 응답은 `Cache-Control: no-store`다.

OTP 요청은 이메일 허용 여부를 열거할 수 없도록 동일한 성공/실패 형태·타이밍 정책을 사용한다. 메일 제공자 실패를 발송 성공으로 꾸미지 않는다. 허용 기준·제공자·만료/시도/쿨다운 수치는 #2에서 설정으로 정하며 fixture 숫자를 운영 정책으로 확정하지 않는다. 오입력/재사용/경합 실패는 `OTP_INVALID`, 만료는 `OTP_EXPIRED`, 반복 시도는 `RATE_LIMITED`, 서비스 설정 오류는 `EMAIL_DELIVERY_UNAVAILABLE`이며, 개별 전달 실패는 공개하지 않고 아래 운영 진단으로 확인한다. UI는 `resendAvailableAt`까지 기다리고 서버의 429 및 `retryAfterSeconds`/`Retry-After`를 우선한다.

인증 정책은 `apps/api/src/auth.ts`의 `authPolicy`를 따른다.

| 항목 | 값 |
|---|---|
| 로그인과 가입 | 회원가입(`purpose: "signup"`)과 재설정(`purpose: "reset"`)은 코드 확인 뒤 일회용 설정 토큰을 발급한다. 토큰의 해시와 용도는 서버에 저장하며 10분까지 유효하다. 설정 단계에서 정규화한 이메일의 교수 계정에 비밀번호를 저장하고 이전 세션을 종료한다. 웹 로그인은 별도 비밀번호 요청으로 세션을 연다. 기존 `/auth/otp/verify`의 OTP 세션은 비밀번호를 설정하기 전까지 이용할 수 있다. |
| 비밀번호 | 15~128자이며 별도의 난수 salt로 scrypt 해시를 저장한다. 비밀번호 로그인은 이메일 기준 15분에 최대 8회까지 시도한다. 틀린 비밀번호와 아직 비밀번호가 설정되지 않은 이메일에 같은 `INVALID_CREDENTIALS`를 반환한다. |
| OTP | 6자리, 5분 만료, 단일 사용, challenge당 검증 5회. 5회 초과는 `RATE_LIMITED`, 새 코드 필요 |
| 발송 제한 | 이메일당 재발송 60초, 1시간 5회. 등록 여부와 무관하게 동일 적용 |
| 세션 | 8시간 고정 만료, 슬라이딩 없음. 로그인마다 새 토큰. 요청에 실린 이전 세션은 폐기 |
| 저장 | `auth_challenges`·`auth_sessions`에 OTP·토큰의 SHA-256만 저장. challenge 행은 24시간 후 삭제 |
| 열거 방지 | 기존 계정과 신규 이메일에 같은 202·challenge·발송 제한을 적용한다. OTP 요청 응답은 최소 1초 |
| Origin | `/v1/*`의 GET/HEAD/OPTIONS 외 요청은 `Origin`이 요청 URL origin과 같아야 함. 아니면 `FORBIDDEN`/403 |

`202`는 요청 접수를 표시한다. 메일 발송은 Worker `waitUntil`에서 실행한다. 발송에 실패한 challenge는 인증에 사용할 수 없으며 제한 계산용 행은 보존한다. 운영 로그에는 고정 코드 `auth.email_delivery_failed`와 분류된 원인만 기록한다. 메일 서비스 설정이 없으면 모든 주소에 동일한 `EMAIL_DELIVERY_UNAVAILABLE`/503을 반환한다. 실제 전달은 운영자의 테스트 이메일 수신으로 확인한다. 발송 제한은 이메일 기준이다. 셀프 가입 이전에 생성된 미등록 challenge는 기존과 같이 검증에 실패한다.

## 수업·팀·학생 계약 — 구현은 #3/#7

| Method / Path | 요청 schema | 성공 status / 응답 schema |
|---|---|---|
| POST `/courses` | `createCourseSchema`: `{name, schedule?}`. `schedule`은 없거나 null이면 미설정 | 201 / `courseSchema`: `{id, professorId, name, createdAt, schedule}` |
| PUT `/courses/:courseId/schedule` | `updateCourseScheduleSchema`: `{schedule: {days, startTime, endTime} \| null}`. null이면 지운다 | 200 / `courseSchema`. 다른 교수의 수업은 404(감사 `course.schedule_set` denied) |
| DELETE `/courses/:courseId` | body 없음 | 200 / `deleteCourseResponseSchema`: `{courseId, deleted: true}`. 학생·팀·등록 대기·팀 배치·Slack 연결·동의·동의 이력·동의서 PDF·문의·성격 검사·회피 요청 기록이 하나라도 있으면 409 `CONFLICT`. 수업 요일·시간·분석 역량·문의 기한·QR 등록 코드 설정은 함께 지운다. 모든 삭제 문이 같은 조건을 다시 확인하므로 동시에 학생이 추가되면 아무것도 지우지 않는다. 다른 교수의 수업은 404(감사 `course.delete` denied) |
| GET `/courses` | body 없음 | 200 / `courseListResponseSchema`: `{courses: Course[]}` |
| POST `/courses/:courseId/students` | `createStudentSchema`: `{displayName}` | 201 / `studentSchema` |
| GET `/courses/:courseId/students` | body 없음 | 200 / `studentListResponseSchema`: `{students: Student[]}` |
| DELETE `/courses/:courseId/students/:studentId` | body 없음 | 200 / `deleteStudentResponseSchema`: `{studentId, deleted: true}`. 동의·동의 이력·문의·평가·분석 근거가 하나라도 있으면 409 `CONFLICT`. 팀 배치와 Slack 연결은 함께 지운다. 다른 수업·다른 교수의 학생은 404(감사 `student.delete` denied) |
| POST `/teams` | `createTeamSchema`: `{courseId, workspaceId, channelId?, name}` | 201 / `teamSchema` |
| GET `/teams` | body 없음 | 200 / `teamListResponseSchema`: `{teams: Team[]}` |
| GET `/teams/:teamId` | body 없음 | 200 / `teamSchema` |
| DELETE `/teams/:teamId` | body 없음 | 200 / `deleteTeamResponseSchema`. 학생 배정·동의 이력·(옛) 재확인 링크·문의·수집 기간이 하나라도 있거나 비활성이 아니면 409. Slack 채널은 그대로 둔다 |
| PUT `/teams/:teamId/members/:studentId` | `setTeamMemberSchema`: `{workspaceId, slackUserId?}` | 200 / `teamMemberSchema`. `slackUserId`가 없으면 Slack 연결 없이 배치할 수 있다. 학생이 같은 수업의 다른 팀에 있으면 배정을 옮긴다. 수업 동의·QR 재확인과 이전 팀의 메시지 참조는 유지된다. 학생은 수업당 한 팀에 속하며, 동시에 다른 팀으로 옮기면 하나만 성공하고 나머지는 409 `CONFLICT`를 반환한다 |
| DELETE `/teams/:teamId/members/:studentId` | body 없음 | 200 / `removeTeamMemberResponseSchema`: `{teamId, studentId, removed: true}`. 팀 배정만 해제하며 이미 배정이 없으면 그대로 200이다. 수업 동의·QR 재확인·문의 기록은 유지된다 |
| PUT `/students/:studentId/slack` | `linkStudentSlackSchema`: `{workspaceId, slackUserId}` | 200 / `studentSlackLinkSchema`: `{studentId, workspaceId, slackUserId}`. 팀 배치와 따로 학생의 Slack 계정을 연결한다 |
| GET `/teams/:teamId/members` | body 없음 | 200 / `teamMemberListResponseSchema`: `{members: TeamMember[]}` |
| POST `/teams/:teamId/invite` | `inviteTeamSchema`: `{studentId}` (한 명씩) | 200 / `inviteTeamResponseSchema`: `{teamId, studentId, status}` |
| GET `/teams/:teamId/membership` | body 없음 | 200 / `teamMembershipSchema`: `{teamId, checkedAt, botInChannel, members, unmappedChannelMembers, complete}` |

`Course`는 `{id, professorId, name, createdAt}`, `Student`는 `{id, courseId, displayName, createdAt}`, `Team`은 `{id, courseId, workspaceId, channelId, name, collectionStatus}`, `TeamMember`는 `{teamId, studentId, courseId, workspaceId, slackUserId}`다(`slackUserId`는 아직 연결 전이면 `null`). workspace는 `{id, slackTeamId, createdAt}`다. 생성 ID/소유 교수/생성 시각/수집 상태는 서버가 결정하며 팀은 `inactive`로 시작한다. createTeam에 `active`나 교수 ID를 추가하면 400이다. `collectionStatus`는 `inactive | active | paused`며 중단/재활성화 검사는 #8에서 구현한다.

멤버 PUT은 같은 매핑의 반복 요청에 같은 결과를 반환한다. 다른 수업 학생은 404, 소유 범위 안의 중복 매핑·채널·팀은 `CONFLICT`/409다. 초대 결과는 `invited | already_member | manual_invite_required`다. 초대 불가능한 플랜/계정은 수동 초대를 안내하며 자동 초대 성공으로 취급하지 않는다. 초대/매핑 성공으로 실제 가입·동의·활성화를 간주하지 않는다. 목록은 페이지네이션 없는 소유 범위 전체 목록이며 확장은 후속 이슈에서 명시한다.

### 채널·멤버 구현 — #7 (`apps/api/src/teams.ts`)

- **팀 생성:** `channelId`가 있으면 기존 채널을 지정하고, 없으면 `teamplanet-{수업}-{팀}` 공개 채널을 만든다. 이름은 NFKC·소문자로 바꾸고 글자·숫자·`_`·`-` 외 문자는 `-`로 바꿔 80자로 자른다. Slack이 연결되지 않았거나 철회됐으면 `SLACK_UNAVAILABLE`/503, `workspaceId`가 연결된 workspace가 아니면 400이다.
- **중복 방지:** Slack을 부르기 전에 같은 workspace의 팀 이름·채널 중복을 확인해 409를 반환한다. 그래서 재시도해도 채널을 다시 만들거나 봇을 다시 참여시키지 않는다. 동시 요청은 DB UNIQUE 인덱스가 막는다. Slack에 같은 이름 채널이 이미 있으면(`name_taken`) 409로 기존 채널 지정을 안내한다.
- **채널 적격성:** `conversations.info`로 공개(`is_private:false`)·비보관·비공유(`is_shared`, `is_ext_shared` 거부)·일반 채널(`is_channel`)인지 확인한다. DM ID는 schema가 먼저 거부한다. 봇이 멤버가 아니면 `conversations.join`으로 참여한다.
- **학생·매핑:** `POST/GET /courses/:courseId/students`는 소유 수업만 다룬다. 팀 배치는 Slack 계정 없이도 된다(`team_members`는 학생을 참조하고, 수집·활성화는 `student_slack_mappings`와 조인하므로 연결 전 학생의 데이터는 모이지 않는다). Slack 연결(멤버 PUT의 `slackUserId` 또는 `PUT /students/:studentId/slack`)은 `users.info`로 같은 workspace의 활성 사람 계정인지 확인한다(삭제·봇·다른 team 거부). 같은 매핑 반복은 Slack 조회 없이 같은 결과, 학생의 다른 계정·수업 안 다른 학생의 같은 계정은 409다.
- **초대:** 매핑된 Slack 계정이 없으면 `manual_invite_required`(workspace 초대는 Slack 관리자가 직접)이고 Slack을 부르지 않는다. 매핑됐지만 팀 멤버가 아니면 409다. `already_in_channel`은 `already_member`, `cant_invite`·`user_is_restricted`·`ura_max_channels`·`no_permission`·`user_not_found`·`org_user_not_in_team`은 `manual_invite_required`, 봇이 채널에 없으면 `CHANNEL_MEMBERSHIP_REQUIRED`/409다. 같은 요청을 다시 보내도 Slack이 중복 초대하지 않는다.
- **멤버십 상태:** `conversations.info`와 `conversations.members`(페이지 전체)만 호출하고 메시지·파일은 읽지 않는다. 결과는 저장하지 않고 조회 때마다 Slack 현재 상태를 반영한다. `complete`는 봇이 채널에 있고, 팀원이 1명 이상이며 모두 Slack 계정이 연결돼 채널에 있고, 매핑되지 않은 계정(봇 제외)이 없을 때만 true다. 다른 앱의 봇도 미확인 계정으로 본다. `complete`는 활성화의 필요조건일 뿐이며 동의·정책 확인은 #8이 한다. 가입·탈퇴의 즉시 이벤트는 #11 범위다.
- **Slack 오류:** rate limit은 `RATE_LIMITED`/429와 Slack `Retry-After`, 연결·네트워크 오류는 `SLACK_UNAVAILABLE`/503이다. 로그에는 메서드와 Slack 오류 코드만 남긴다.
- **감사:** `team.create`, `student.create`, `team.member_set`(남의 팀·학생 시도는 `denied`), `student.slack_link`(남의 학생은 `denied`), `team.member_remove`(남의 팀·학생은 `denied`), `team.invite`.

### 공용 QR 학생 등록 — #93 (`apps/api/src/registration.ts`)

교수가 수업 공용 QR 하나를 띄우면 학생이 학번·이름·학과·학년·Slack 메일을 직접 낸다. 학생 본인 확인은 하지 않고 교수가 확정한다. 제출만으로는 학생·동의·수집이 생기지 않는다.

| 경로 | 권한·입력 | 응답 |
|---|---|---|
| GET `/courses/:courseId/join-code` | 소유 교수 | `joinCodeStatusSchema`: `{courseId, open, issuedAt}` |
| POST `/courses/:courseId/join-code` | 소유 교수 | 201 `{joinUrl, issuedAt}`. 새 코드를 만들고 이전 QR은 무효. 코드는 해시만 저장하고 URL fragment(`/join#<코드>`)로만 전달 |
| DELETE `/courses/:courseId/join-code` | 소유 교수 | QR 닫기 |
| POST `/join/lookup` | 코드 `{code}` | `{courseName}`. 닫힌·바뀐 코드는 404 |
| POST `/join` | 코드 `registrationInputSchema` | 201 `joinResponseSchema`: `{courseName, inquiryUrl}`. `inquiryUrl`은 학생 개인 문의 링크(`/inquiries#<token>`, 해시만 저장, 교수 확정 뒤에만 열림, #94). 등록 대기에만 쓴다. 수업당 대기 300건을 넘으면 409 |
| GET `/courses/:courseId/registrations` | 소유 교수 | `{registrations}`. 각 행에 서버 1차 검사 `warnings`(학번·메일 중복 제출, 이미 등록된 학번·메일·이름, 명단에 없음, 명단에 같은 이름 여럿)와 합칠 명단 학생 `rosterStudentId` |
| POST `/courses/:courseId/registrations/confirm` | 소유 교수 `{ids}` | `{confirmed, discarded}`. 학번 없는 같은 이름의 명단 학생이 하나면 그 학생에 채우고, 아니면 새 학생을 만든다. 수업 안 학번이 겹치면 409(`students_course_number_unique`) |
| POST `/courses/:courseId/registrations/discard` | 소유 교수 `{ids}` | `{confirmed, discarded}` (성격 검사·회피 요청도 함께 삭제) |
| POST `/join/roster` | 공개 `{code}` | `{students: [{id, displayName}]}` — #72 회피 학생 선택용 |
| POST `/join/profile` | 공개 `{code, access, answers[20] (1~5), avoid: studentId[] ≤ 2}` | `{scores}`. `access`는 `/join`이 준 개인 링크 토큰. 다른 수업 학생·없는 토큰 404, 본인(확정 전에는 같은 이름의 명단 학생) 400. 다시 내면 바뀐다 |
| POST `/courses/:courseId/matching` | 소유 교수 `{seed?}` | `matchingResultSchema` — #73 제안. 같은 입력·시드면 같은 결과 |
| POST `/courses/:courseId/matching/evaluate` | 소유 교수 `{assignments}` | `matchingResultSchema` (`seed: null`) — 교수가 고친 배치의 팀별 충돌 |
| POST `/courses/:courseId/matching/approve` | 소유 교수 `{assignments}` | `{placed}`. 모든 학생을 한 번씩 담아야 하고(아니면 409), 충돌이 1건이라도 있으면 409. 수업의 팀 배치를 한 트랜잭션으로 바꾸고 `team.matching_approve` 감사 |

경고는 확정을 막지 않는다. 화면은 경고가 있는 행을 체크 해제한 채 보여 준다. 학생 행에는 `studentNumber`, `department`, `grade`, `slackEmail`(QR로 등록한 학생만, 나머지는 null)이 붙는다. 감사: `course.join_code_issue`, `course.join_code_close`, `student.registration_confirm`, `student.registration_discard`.

## 수업 동의·팀 활성화 계약

| Method / Path | 요청 schema | 성공 status / 응답 schema |
|---|---|---|
| GET/PUT `/courses/:courseId/pilot` | PUT `coursePilotSchema`: `{consentVersion, endsAt}` | 200 / `coursePilotResponseSchema` |
| PUT `/courses/:courseId/consents/:studentId` | `setConsentSchema`: `{status, version, evidenceRef?}` | 200 / `consentSchema` |
| GET `/courses/:courseId/consents` | body 없음 | 200 / `consentListResponseSchema`: `{consents: Consent[]}` |
| POST `/courses/:courseId/consent-documents` | multipart: `file`(PDF, 20MB 이하, `%PDF-`로 시작), `studentIds`(JSON 배열, `consentDocumentStudentsSchema`) | 201 / `consentDocumentSchema`: `{id, fileName, size, uploadedAt, studentCount}`. 고른 학생을 수업의 현재 동의서 버전으로 granted 처리하고 증빙은 `consent_document:<id>`. 이미 같은 버전으로 동의한 학생은 이력이 늘지 않는다(#94) |
| GET `/courses/:courseId/consent-documents` | body 없음 | 200 / `consentDocumentListSchema`: `{documents}` |
| GET `/courses/:courseId/consent-documents/:documentId/file` | body 없음 | 200 PDF 원본(`attachment`, `no-store`). 소유 교수만, 그 외 404 |
| POST `/teams/:teamId/activate` | `activateTeamSchema`: `{}` | 200 / `activateTeamResponseSchema`: `{teamId, collectionStatus:"active", activatedAt}` |
| POST `/teams/:teamId/deactivate` | `deactivateTeamSchema`: `{}` | 200 / `collectionStatusResponseSchema` |
| GET `/teams/:teamId/collection` | body 없음 | 200 / `collectionStatusResponseSchema`: `{teamId, collectionStatus, windows}` |

`Consent`는 `{courseId, studentId, teamId, status, version, recordedAt}`다. `teamId`는 현재 배정이며 미배정이면 `null`이다. 학생 재확인(`studentConfirmedAt`, `/consent-confirmations/*`)은 #94에서 없앴다. 상태는 `pending | granted | declined | withdrawn`이다. 외부 변경 요청은 `granted | declined | withdrawn`을 허용한다. 기록이 없는 학생은 미동의로 취급한다. `recordedAt`은 서버 시각이며 클라이언트 주입은 400이다. 응답은 저장된 최신 상태다. 행위자와 증빙 참조는 동의 이력에 연결한다.

서버는 교수 소유권, 학생의 수업 소속, 승인된 동의서 버전과 증빙을 검증한다. 기존 `/teams/:teamId/consents` 경로는 호환을 위해 유지한다. 팀 목록은 현재 팀원을 기준으로 조회하고, 변경과 링크 발급은 그 팀의 수업 동의에 적용한다. 팀 경로의 변경 응답은 미배정 시 요청 경로의 `teamId`를 반환한다. 철회 시 현재 팀의 수집을 중지하고 해당 수업의 이전 팀에서 수집한 학생 참조도 무효화한다.

활성화는 `{}`만 받으며 `consentApproved:true` 같은 우회 플래그를 거부한다. #5 운영 정책 승인, 모든 실제 참가자의 유효한 동의, bot/채널 권한과 멤버십을 서버에서 확인한다. 실패는 `POLICY_NOT_APPROVED`, `CONSENT_REQUIRED`, `CHANNEL_MEMBERSHIP_REQUIRED`/409 또는 `SLACK_UNAVAILABLE`/503이다. fixture의 `synthetic-policy-v1`은 승인 정책이 아니며 수집을 허용하지 않는다.

### 동의 gate 구현 — #8 (`apps/api/src/consents.ts`, `packages/collection`)

- **승인된 동의서 버전:** `consent_policies`에 운영자가 D1로 직접 넣은 버전만 승인된 것이다. 행은 동의서와 모델 전송 고지(ADR-0003)를 확인했다는 뜻이며 API로는 추가할 수 없다. 교수는 `PUT /courses/:courseId/pilot`로 승인된 버전과 실제 수업 종료일(미래)을 정한다. 버전을 바꾸면 그 수업의 활성 팀이 즉시 `policy_changed`로 멈추고, 이전 버전의 동의는 무효다.
- **유효한 동의(서버 판정):** ① `consents.status = granted`, ② 수업의 현재 버전. 학생 재확인은 #94에서 없앴다([ADR-0004](ADR/0004-course-qr-and-consent-pdf.md)). 동의는 보통 교수의 동의서 PDF 업로드로 기록된다.
- **이력:** 수업·학생 기준 `consents` upsert가 트리거로 `consent_history`를 추가한다. 같은 batch에서 `consent_evidence`가 그 이력 행에 기록 교수와 `evidenceRef`를 붙인다. 이력은 `recorded_at`, 동률이면 `id` 순서다. 같은 상태·버전 반복 PUT과 팀 변경은 동의 이력을 추가하지 않는다. 다른 수업 학생은 404다.
- **동의서 PDF (#94):** 원본은 R2 `CONSENT_DOCS`의 `consent-documents/<courseId>/<id>.pdf`에 두고 `consent_documents`가 가리킨다. R2에 먼저 쓰고 D1 batch(문서 행·동의 upsert·증빙·감사)가 실패하면 R2 객체를 지운다. 수업 동의 삭제(`purgeCourseConsents`)는 같은 batch에서 문서 행을 지우고 키를 `consent_document_deletions`에 넣으며, 보관 sweep이 R2에서 지운다.
- **활성화:** 수업 설정(승인 버전·미래 종료일) → #7의 실시간 멤버십 `complete` → 모든 팀 멤버의 유효한 동의 순서로 확인한다. 실패는 `POLICY_NOT_APPROVED`, `CHANNEL_MEMBERSHIP_REQUIRED`, `CONSENT_REQUIRED`/409이고 `team.activate`/`denied` 감사 행이 남는다. 마지막 UPDATE가 같은 조건을 SQL 안에서 다시 검사하므로 확인과 쓰기 사이에 철회가 끼어도 활성화되지 않는다. 이미 활성이면 같은 `activatedAt`을 돌려준다.
- **허용 구간:** 활성화마다 `collection_windows`에 열린 구간 하나가 생긴다(팀당 열린 구간 1개, 부분 UNIQUE 인덱스). 철회·거절, 버전 변경, 교수 중지(`POST …/deactivate`)는 같은 batch에서 팀을 `paused`로 바꾸고 구간을 닫는다. 닫힌 구간과 `consent_history`로 과거 허용 구간을 재구성한다. 재활성화는 모든 확인을 처음부터 다시 한다.
- **공통 guard (`@teamplanet/collection`):** `collectionGate(db, {teamId, at, now, slackUserId?})`는 팀 활성·승인 버전·종료일·`at`이 허용 구간 안인지·사용자가 유효 동의를 가진 팀 멤버인지를 확인하고 막힌 이유를 돌려준다. #11 Events와 #12 History는 수신 때와 저장 직전에 이 함수를 다시 부른다. `pauseTeam(db, teamId, reason, at)`은 멈춤 SQL을 돌려주므로 원인 쓰기와 같은 batch로 실행한다. 신규 비동의 멤버·멤버 이탈·봇 제거 이벤트의 자동 멈춤은 #11이 이 함수로 연결한다.
- **감사:** `course.pilot_set`, `consent.set`, `consent.document_upload`, `team.activate`(성공·거부), `team.deactivate`.

## 오류 envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "요청 형식을 확인하세요.",
    "requestId": "request_00000000-0000-4000-8000-000000000001",
    "retryable": false,
    "issues": [{"path": ["email"], "message": "유효한 이메일을 입력하세요."}]
  }
}
```

`code`, `message`, `requestId`, `retryable`은 필수, `issues`, `retryAfterSeconds`는 선택이다. `issues.path`는 필드명/배열 인덱스다. 입력값·OTP·토큰·SQL·학생 대화는 오류나 로그에 복사하지 않는다. 코드/HTTP 상태의 단일 정의는 `apiErrorStatus`다.

| HTTP | code |
|---|---|
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHENTICATED`, `OTP_INVALID`, `OTP_EXPIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT`, `CONSENT_REQUIRED`, `CHANNEL_MEMBERSHIP_REQUIRED`, `POLICY_NOT_APPROVED` |
| 429 | `RATE_LIMITED` (`Retry-After`가 있으면 `retryAfterSeconds`와 일치) |
| 503 | `EMAIL_DELIVERY_UNAVAILABLE`, `SLACK_UNAVAILABLE` |
| 500 | `INTERNAL_SERVER_ERROR` |

`retryable:true`도 무제한/자동 재시도를 의미하지 않는다. OTP 만료 시 새 코드를 요청하고 동의/권한 실패 시 필요한 상태를 해결한다. 없는 리소스와 다른 교수 리소스의 오류 메시지는 같다. API 기본 404/500도 이 envelope를 사용한다.

## 기존 DB 업그레이드

신규 migration은 평가·메시지·run·동의 테이블을 재생성하거나 수정하지 않는다. `limitations_json`, `requires_human_review`, `professor_override_json`, `consent_history` ID·기록·INSERT/UPDATE 트리거를 보존한다. 기존 팀의 `course_id`는 NULL로 남으며 소유권 조인에서 제외한다. 새 팀은 수업을 필수화하고 이미 소유권이 있는 팀의 소유권 제거도 거부한다. 기존 팀을 임의 교수에게 귀속시키거나 레거시 수집 상태만 보고 재개하지 않는다. 소유권 없는 팀은 후속 수집/분석 guard에서도 기본 거부해야 한다.

여러 workspace 또는 중복 팀/채널이 있으면 migration이 실패하며 자동 병합/삭제하지 않는다. 충돌 해결과 레거시 소유권·ID 이관은 관리자가 근거를 확인한 별도 변경으로 수행한다. production 조회/배포는 이번 검증에 포함하지 않는다. 업그레이드 전에 다음 쿼리로 충돌을 확인할 수 있다.

```sql
SELECT count(*) AS workspace_count FROM workspaces; -- 0 또는 1
SELECT workspace_id, channel_id, count(*) FROM teams GROUP BY workspace_id, channel_id HAVING count(*) > 1;
SELECT workspace_id, name, count(*) FROM teams GROUP BY workspace_id, name HAVING count(*) > 1;
```

`bun run db:generate`로 schema/snapshot을 유지하고 migration SQL의 수동 트리거도 보존한다. `drizzle-kit push`는 트리거 설치 경로가 아니다. 로컬 D1 및 합성 업그레이드 검증은 `packages/db/README.md`를 참고한다.

## 후속 계약과 미결 결정

비동기 작업은 `packages/contracts/src/jobs.ts`의 version 1 `QueueEnvelope`와 event/run:stage:chunk 멱등 key를 사용한다. 원문·토큰 대신 저장소 참조만 전달한다. 실제 handler 등록 전 작업은 성공으로 처리하지 않는다. 공개 HTTP 큐 발행/복구 엔드포인트는 추가하지 않으며 내부 producer와 운영자 도구를 사용한다. 재시도·DLQ·체크포인트 계약은 `QUEUE_OPERATIONS.md`를 참고한다.

## Slack 설치·연결 — #6 (`apps/api/src/slack.ts`)

각 계정은 Slack workspace 하나에 bot을 설치할 수 있다. 앱 설정은 [`apps/api/slack-manifest.json`](../apps/api/slack-manifest.json)이고 절차는 [SLACK_ONBOARDING.md](SLACK_ONBOARDING.md) 1단계다. POST `/slack/events`는 아래 "Slack Events 수신"을 따른다.

| Method / Path | 인증 | 응답 |
|---|---|---|
| GET `/slack/install` | 교수 세션 | 302 → `https://slack.com/oauth/v2/authorize`. 설정 secret이 없으면 `SLACK_UNAVAILABLE`/503 |
| GET `/slack/oauth/callback` | state + 같은 세션 | 항상 302 → `/workspace?slack=<outcome>` (`slackInstallOutcomeSchema`) |
| GET `/slack/connection` | 교수 세션 | 200 / `slackConnectionSchema`: `{status, workspace, missingScopes}`. Slack 확인 실패는 `SLACK_UNAVAILABLE`/503(retryable) |
| GET `/slack/users` | 교수 세션 | 200 / `slackUserListResponseSchema`: `{workspaceId, users: [{id, displayName, realName}]}`. `users.list`(users:read)로 연결된 workspace의 활성 사람만 반환한다. 봇·탈퇴·다른 workspace 사용자와 이메일은 제외한다. 학생 계정 선택과 이름 자동 매핑에 쓴다. 미연결은 `SLACK_UNAVAILABLE`/503 |

- **Bot scope:** `channels:history`, `channels:join`, `channels:manage`, `channels:read`, `files:read`, `users:read`. 공개 채널만 쓰므로 `groups:*`/`im:*`는 요청하지 않는다. 2026-10-28 docs.slack.dev의 각 메서드 문서로 확인했다. 테스트가 manifest와 코드 목록이 같은지 검사한다.
- **state:** 32바이트 난수. DB에는 SHA-256만 저장하고 시작한 세션 토큰 해시에 묶는다. 10분 만료, 조건부 UPDATE로 한 번만 쓴다. 다른 세션·재사용·만료·위조는 모두 `invalid_state`다. SameSite=Lax 세션 쿠키는 Slack에서 돌아오는 최상위 GET 이동에 실린다.
- **결과(outcome):** `installed`, `reinstalled`, `insufficient_scope`(설치는 저장, 부족 scope 표시), `cancelled`(Slack `error=access_denied`), `invalid_state`, `workspace_mismatch`, `failed`(코드 교환 실패·user token·enterprise 설치·설정 누락). 웹은 이 값을 안내 문구로만 쓴다.
- **계정별 설치:** 첫 설치가 `workspaces` 및 설치 행을 만든다. 설치 계정이 같은 Slack team에 재설치하면 토큰을 갱신한다. 다른 계정 소유의 설치 또는 같은 계정의 두 번째 설치 요청에는 `workspace_mismatch`와 `slack.install`/`denied` 감사 행을 남긴다. 기존 팀은 등록된 workspace의 연결을 계속 사용하며, 연결 상태의 기본값은 로그인 계정이 설치한 workspace다.
- **토큰 저장:** bot token(`xoxb-`)은 `SLACK_TOKEN_KEY`(32바이트 base64 secret)로 AES-GCM 암호화해 `slack_installations.token_ciphertext`에 둔다. workspace ID를 AAD로 써서 다른 행에서는 열리지 않는다. client secret은 Basic 인증 헤더로만 보낸다. 응답·로그·감사에는 토큰·code·secret이 없고 로그는 Slack 오류 코드만 남긴다.
- **연결 확인:** `auth.test`만 호출하고 `x-oauth-scopes` 헤더로 현재 scope를 비교한다. 메시지·파일·멤버를 읽지 않으므로 동의 전 백필이 없다. `token_revoked`·`invalid_auth`·`account_inactive`·`token_expired`·`not_authed`면 토큰을 지우고 `revoked`로 바꾼다. rate limit·장애는 철회로 보지 않고 503이다. 다시 설치하면 `connected`로 돌아온다.
- **상태:** `not_connected | connected | insufficient_scope | revoked`. 채널별 bot membership 확인은 #7, Events의 `app_uninstalled`/`tokens_revoked` 즉시 반영은 #11이 한다.

## Slack Events 수신 — #11 (`apps/api/src/events.ts`, `packages/collection/src/events.ts`)

POST `/v1/slack/events`는 교수 세션·Origin 검사 대신 Slack 서명으로 인증한다. manifest의 `event_subscriptions`가 `message.channels`, `member_joined_channel`, `member_left_channel`, `app_uninstalled`, `tokens_revoked`를 구독한다(추가 scope 없음).

- **서명:** `SLACK_SIGNING_SECRET`으로 `v0:<timestamp>:<원문 body>`의 HMAC-SHA256을 WebCrypto로 비교한다. timestamp가 5분보다 차이 나거나 서명이 틀리면 401이고 아무것도 저장·enqueue하지 않는다. secret이 없으면 503. 웹은 `/v1/*` 요청을 원문 그대로 API에 넘긴다. `url_verification`은 서명 확인 뒤 `challenge`만 돌려준다.
- **접수:** 설치된 workspace(`team_id`)와 앱(`api_app_id`)이 아니면 무시한다. `event_id`로 중복을 막아 Slack 재전송은 200만 받는다. 수집하지 않는 이벤트(DM·group DM·비공개 채널, 등록되지 않은 채널, 봇, 활성 구간 밖, 기타 subtype·이벤트 종류)는 `slack_event_refs`에 id와 `ignored:<이유>`만 남기고 채널·사용자·ts는 남기지 않는다.
- **원문 비보관:** 메시지 본문은 접수 중 SHA-256 지문을 만들 때만 메모리에 있다. `slack_event_refs`와 Queue job에는 id·kind·채널·ts·작성자·revision·지문만 있다. 테스트가 DB 전체와 Queue envelope에 본문이 없는지 확인한다.
- **gate 두 번:** 접수 때 `collectionGate`로 팀 활성·허용 구간·작성자 동의를 확인한다. Consumer(`slack.event` handler)가 저장 직전에 다시 확인하고, 저장 batch 첫 문장(`stillCollectable`)이 같은 트랜잭션에서 팀 활성·정책·종강과 작성자 동의를 한 번 더 확인한다. 확인과 쓰기 사이에 철회·멈춤이 오면 batch 전체가 롤백되고 job 재시도에서 `ignored:team_inactive` 등으로 끝난다. 동의 없는 작성자의 메시지는 저장하지 않고 채널을 `unknown_participant`로 멈춘다. 이때 접수 참조에는 채널·작성자 ID만 남기고 메시지 ts·스레드·revision·본문 지문은 기록하지 않는다.
- **메시지 참조(`message_refs`):** 채널+Slack ts가 PK다. 더 새로운 revision(`edited.ts`)만 반영하므로 중복·순서 역전에도 최종 상태 하나가 남는다. 삭제는 tombstone(작성자·지문 없음)이며 늦게 온 생성·수정이 되살리지 못한다. 기존 `messages` 테이블(본문 열)은 쓰지 않는다. thread_ts는 저장하고 스레드 복원은 #12가 한다.
- **참가자 변화:** 동의 없는 사용자 입장 → `unknown_participant`, 팀 멤버 퇴장 → `member_left`, 봇 퇴장 → `bot_removed`로 팀을 멈춘다. `app_uninstalled`·bot `tokens_revoked`는 저장된 토큰을 지우고 workspace의 활성 팀을 `slack_revoked`로 멈춘다.
- **처리 지표:** `slack_event_refs.outcome`(`queued`, `stored`, `tombstoned`, `ignored:*`, `paused:*`, `revoked`)과 `processed_at`. 실패·재시도는 기존 `job_failures`/DLQ를 따른다. 모두 원문·토큰이 없다.

분석은 POST `/analysis-runs` (`analysisRunRequestSchema`: `{teamId,from,to}`), GET `/analysis-runs/:id`, `/analysis-runs/:id/assessments`, POST `/analysis-runs/:id/finalize`를 유지한다. 상태는 `queued → collecting → evidence_extraction → assessment → review → awaiting_professor → finalized`, 오류 상태는 `blocked_provider_billing`, `failed_provider_auth`, `rate_limited`, `failed_model`, `failed_data`, `cancelled`다. `CompetencyAssessment`의 근거·반례·limitations·requiresHumanReview를 보존한다.

#15 공통 `rubricSelectionSchema`는 `{rubricVersion:"communication-v1",selectedCompetencies:["clarity"]}` 형태로 1~4개의 중복 없는 key를 검증한다. #3은 교수 소유 수업 설정 API/Drizzle schema/신규 migration에 이 구성을 포함하고 #9는 초기 선택 UI를 구현한다. 현재 createCourse schema에는 아직 이 필드가 없으므로 해당 후속 변경 전 전송하면 거부된다. #16은 클라이언트 임의 선택 대신 서버의 수업 설정을 run에 스냅샷한다. `assessmentSetSchema`로 학생×선택 key 전체를 검사하고 #17~#20은 원문/행위자/동의/최신성까지 검증한다. 미선택 항목을 생성하거나 빈 결과로 누락시키지 않는다.

공급자 402는 기존 `ProviderBillingError` 계약을 유지한다. 인증·팀·동의 오류와 별도이며 `apiErrorSchema`로 파싱하지 않는다.

```json
{"error":{"code":"OPENROUTER_BILLING_BLOCKED","kind":"insufficient_credits","source":"openrouter_credits","providerStatus":402,"retryable":false}}
```

`kind`는 `insufficient_credits | key_limit_exhausted | in_flight_budget | unspecified_provider_billing`이다. provider가 명시적 지연을 제공한 in-flight budget만 일시적 재시도가 가능하다. 일반 잔액 부족 402 자동 재시도·앱 비용 상한·모델 자동 폴백을 추가하지 않는다. #5 서비스 정책은 아래 인수인계를 따르며 루브릭·모델/전송 결정은 ADR-0003을 따르며 실제 외부 전송 고지와 Slack scope(#6)는 시작 전 확인 대상이다.

## History·Replies 보정 — #12 (`packages/collection/src/history.ts`)

HTTP API는 없다. 분석(#16)이 `slack.history` job(`{requestId, teamId, fromMs, toMs}`, key `history:<teamId>:<requestId>`)을 넣고 결과를 `collection_coverage`(request_id 기준)에서 읽는다. Consumer가 실행하며 API와 같은 `SLACK_TOKEN_KEY`로 bot token을 연다.

- **확인한 Slack 조건(2026-10-28, docs.slack.dev):** `conversations.history`·`conversations.replies`는 bot `channels:history`(공개 채널), Tier 3(분당 50회 이상). 2025-05-29 비 Marketplace 상용 앱 제한(분당 1회·15개)은 내부 custom app에 적용되지 않는다. 이 앱을 다른 조직에 배포하면 적용되므로 그때 다시 확인한다. 페이지는 200개, cursor 기반이다.
- **범위:** 팀의 허용 구간(`collection_windows`)과 요청 `[fromMs, toMs)`의 교집합만 읽는다. Slack에는 `oldest`/`latest`를 inclusive로 보내고 `start ≤ ts < end`인 메시지만 남긴다. Slack ts `s.micro`는 ms로 내림해 비교하며 같은 ts의 구간 시작은 포함, 끝은 제외다. 활성화 전 시각은 Slack에 묻지도 않는다. 요청 범위에 허용 구간 밖 시간이 있으면 `partial` + `outside_allowed_window`다.
- **gate:** 페이지마다 팀 단위 `collectionGate`, 메시지마다 작성자 동의를 확인한다. 동의 없는 작성자·봇·시스템 메시지는 저장하지 않고 `excluded` + `unconsented_author_excluded`로 남긴다. 팀이 멈추면 `failed`/`team_inactive`로 끝낸다. 페이지·스레드·완료 쓰기는 같은 D1 batch 안에서 팀 활성·정책·종강과 병합 작성자의 동의를 다시 확인하고, 그사이 철회·멈춤이 있으면 batch 전체(참조, 삭제 보정, 개수, cursor, 완료 상태)를 되돌린다. 팀이 멈췄으면 `failed`, 작성자 동의만 바뀌었으면 재시도해 그 작성자를 제외한다.
- **스레드:** 구간 안 루트(`reply_count > 0`)는 replies를 끝까지 읽는다. 구간보다 먼저 시작한 스레드는 Events로 알려진 루트만 replies를 읽고, 루트 자체는 가져오지 않는다(`thread_root_outside_window`). Events로도 모르는 오래된 스레드의 새 답글은 놓칠 수 있어 모든 coverage에 `older_thread_replies_from_events_only`를 붙인다.
- **병합:** #11과 같은 `mergeMessage`라 중복 없이 더 새로운 revision만 반영하고 tombstone은 되살아나지 않는다. 본문은 지문 계산 중에만 메모리에 있다. 실행 시작 시각을 `verified_at`으로 찍고, 구간을 끝까지 읽은 뒤 실행 전에 있던 참조 중 Slack에 없는 것을 삭제(tombstone)로 보정한다(`tombstoned`). 동의가 없어 저장하지 않은 메시지도 "본 것"으로 찍어 삭제로 오인하지 않는다.
- **페이지 검증:** `messages` 배열과 `has_more`가 없거나, `has_more`와 `next_cursor`가 서로 맞지 않는 응답(예: `has_more: true`인데 cursor 없음)은 끝으로 보지 않고 재시도한다. 그런 응답으로는 삭제 보정이나 완료를 하지 않는다(History·Replies 공통).
- **재개:** 페이지마다 cursor를 job checkpoint(`h<구간>p<페이지>`)에 병합 쓰기와 같은 트랜잭션으로 저장한다. 중단·재시도 시 마지막 cursor부터 이어서 읽는다. 429는 Slack `Retry-After`로 job을 재시도하고, 네트워크·일시 오류도 재시도한다.
- **실패는 데이터 없음이 아니다:** `missing_scope`, `not_in_channel`, `channel_not_found`, 토큰 철회 등은 `failed`/`<오류 코드>`로 끝난다. 재시도가 바닥나 job이 dead가 되면 coverage는 `running`으로 남는다. 분석은 `complete`만 전체 수집으로 보고 `running`·`partial`·`failed`는 한계로 표시해야 한다.

## #5 파일럿 정책 인수인계 — 후속 API 확장

[운영 정책](PRIVACY_AND_DATA.md)과 [ADR-0002](ADR/0002-pilot-policy.md)를 기준으로 #8/#9에서 교수의 오프라인 동의 확인+학생 QR 재확인·증빙 참조·계정/수업/버전 연결을 확장한다. 공개 QR/체크박스만으로 임의 학생의 동의를 쓰지 못하게 한다. 전원 사전 동의·고정 참가자 파일럿을 전제로 대체 평가/개정 전용 UI는 제외하되 서버 gate는 유지한다. 이 문서는 새 엔드포인트/공유 타입이 구현됐다는 뜻이 아니다.

수업에는 실제 종료일·교수 연락처를, 문의에는 교수 설정 답변/보관 기한 n일과 접수별 만료 시각을 정의해야 한다. 문의는 접수+n일에 답변 여부와 무관하게 자동 삭제하며 설정 변경으로 기존 기한을 암묵적으로 바꾸지 않는다. 요약·리포트·근거/관련 이력은 수업 종료 후 3개월에 삭제한다. 구체 필드·공유 schema·런타임 검증·migration은 해당 구현 PR에서 함께 제공한다.

#11/#12/#13/#16은 Slack 원문을 장기 저장하지 않고 참조·revision/지문·요약을 보관한다. 기존 messages.text와 평가 schema를 이번 문서 PR에서 삭제하지 않는다. 원문 재검증 실패/불일치와 실제 삭제를 구분하며, 근거 링크 제외 및 교수 확정본 무효화·재검토 상태를 #14/#22/#23에서 표현한다. 열람·확정·출력은 최신 원문 검증을 거쳐야 하고, 학생 페이지는 본인 동의/문의에 한정한다. 학생 피드백은 교수가 검증된 리포트를 출력해 전달한다.

Events 원문 참조 접수와 Consumer source 쓰기는 collectionWriteGuard를 같은 D1 batch의 첫 검사로 실행합니다. 현재 팀·허용 구간·전체 참가자/정확한 동의 이력·작성자 매핑이 변경되면 참조·checkpoint·처리 완료 쓰기 전체를 rollback하고 재시도/차단합니다. 미적용 Events migration은 동의 이력 FK migration 0008과 번호가 겹쳐 SQL 내용 보존 상태로 0009_brainy_scarlet_spider로 정리하고 통합 schema에서 metadata를 재생성했습니다.

수업 초기 설정은 실제 startsAt·endsAt을 저장하고 소유 교수의 이메일을 서버에서 반환해 표시합니다. 시작/종료 역전은 거부하고 과거 클라이언트의 startsAt 생략은 기존 값을 보존합니다. 문의 기한 n은 #30, 학생 개인 QR은 #29에서 연결합니다. 0008 동의 FK·0009 Events·0010 History를 보존하고 설정 migration은 미적용 상태에서 0011로 재정합했습니다.

학생 QR #29: 교수는 같은 수업 학생의 오프라인 동의를 Slack 가입 전에 기록할 수 있고, 본인 확인 후 개인 fragment 링크/QR을 직접 전달합니다. 미매핑 참가자는 API 활성화 및 최종 DB 쓰기 모두 차단합니다. 학생 조회는 현재 grant/정책/수업 유효성을 검증하고 담당 교수 이메일을 반환하며 교수 쿠키를 사용/발급하지 않습니다. 기존 원자적 링크 발급·학생 확인·수집 guard를 보존합니다. 자세한 절차는 STUDENT_CONFIRMATION.md를 따릅니다.
# 데이터 수명주기 API

#31 학생별 리포트는 `GET /v1/analysis-runs/:id/reports/:studentId`, `POST /:studentId/print`다. `reports.ts`의 strict schema를 사용하며 교수 확정·원문·유효성·보관 기한과 학생 범위를 매번 검증한다. 인쇄는 hash/확정 시각·개인정보 확인을 추가로 요구한다. 오류와 브라우저 인쇄 승인·수명주기 및 #24 합성 테스트 경로는 [STUDENT_REPORTS.md](STUDENT_REPORTS.md)를 따른다.

#23 교수 확정은 `POST /v1/analysis-runs/:id/finalize`와 `GET /:id/finalization`이다. `finalization.ts`의 strict schema, expectedRunVersion/artifactHash/requestId, 필수 검토 집합과 별도 immutable 사람 판단을 사용한다. 현재 원문 검증과 동일 batch의 상태·소유권·유효성 검사, 중복/충돌 및 수명주기 규칙은 [PROFESSOR_FINALIZATION.md](PROFESSOR_FINALIZATION.md)를 따른다.

#22 결과 API는 `GET /v1/analysis-runs/:id/assessments`, `/evidence/:evidenceId`, `/messages/:messageId?after=<internal-id>`다. 공유 `results.ts`와 [RESULT_VIEWER.md](RESULT_VIEWER.md)를 따른다. 소유권·현재 원문/이미지·요약/후보 일관성을 검증하고 내부 manifest의 허용 스레드만 20개씩 반환한다. 404 타인/없음,409 미완료/무효,503 Slack 검증 장애이며 no-store다. 원문·이미지 URL·토큰을 영구 저장하지 않는다.

#14의 교수 소유권 보호 상태·무효화·조기 삭제/재시도는 [DATA_LIFECYCLE.md](DATA_LIFECYCLE.md)와 `packages/contracts/src/lifecycle.ts`를 따른다. 무효화는 교수 확정본에도 적용하며, validity 없는 과거 실행은 검증 전 차단한다.

학생 문의 #30은 [INQUIRIES.md](INQUIRIES.md)와 `packages/contracts/src/inquiries.ts`를 따른다. 수집 동의와 분리된 본인 문의 권한, 접수 당시 n일, 일회성 ticket, 만료 조회 차단과 자동 삭제를 사용한다.

분석 실행 #16의 POST/GET·취소·재개, UTC 기간/시간대·idempotencyKey와 A/B/C JSON/오류/버전은 [ANALYSIS_CONTRACT.md](ANALYSIS_CONTRACT.md)를 따른다. `@teamplanet/contracts/analysis-fixtures`로 #18/#19를 독립 구현한다.

#20은 실제 단계 handler·정규화 출력·오류/재개를 연결한다. `GET /v1/analysis-runs/:id/artifacts`는 소유 교수의 현재 원문/이미지 재검증 뒤 `analysisArtifactsSchema`를 반환한다. 완료 전/무효409, 타인/없음404, Slack 장애503이며 원문/이미지 bytes는 포함하지 않는다. 실행 error에는 선택적인 `retryAfterSeconds`와 실제402의 `billing:{providerStatus:402,kind}`가 추가된다. 결과 불명은 PROVIDER_OUTCOME_UNKNOWN이고 자동 재전송/일반 resume를 막는다. 자세한 transaction·receipt-only retry·보관은 [ANALYSIS_PIPELINE.md](ANALYSIS_PIPELINE.md)를 따른다.

#24의 `POST /v1/analysis-history`는 `{teamId,from,to,timezone,requestId}`를 받아 기존 `slack.history` outbox를 만든다. 교수 소유권·수업/선택 설정·과거 허용 기간·현재 수집/동의 gate를 통과해야 하며 원문이나 모델 결과를 반환하지 않는다. `GET /v1/teams/:teamId/analysis-history/:requestId`는 같은 소유권 하에 `{requestId,teamId,from,to,status,coverage,errorCode}`를 반환한다. 동일 ID/범위 재전달은 같은 작업이며 다른 범위/팀의 ID 재사용은409다. 새 팀도 이 경로로 coverage를 준비할 수 있고, 프리뷰/생성의 complete 요구는 유지한다. 실제 History 처리도 각 페이지와 저장 직전에 동의를 다시 검사한다.

교수 팀 분석 화면 #21은 보호된 `GET /v1/analysis-dashboard`, `POST /v1/analysis-preview` (`{teamId,from,to,timezone}`), `GET /v1/teams/:teamId/analysis-runs?before=<version>`를 제공한다. `packages/contracts/src/dashboard.ts`의 strict schema를 사용하며 프리뷰와 생성은 같은 서버 eligibility를 검증한다. 프리뷰는 차단 사유/선택 역량/기간/coverage metadata만 반환하고 수집·모델 호출·run 생성은 하지 않는다. 이력은 버전 내림차순 20개와 `nextBefore`로 페이지를 이어간다. 세션401·Origin403·타인/없는 팀404를 유지한다. 전체 complete coverage가 있지만 참조가 없는 기간의 새 생성은409이며, 아직 확인되지 않은 coverage를 데이터 없음으로 표현하지 않는다. 자세한 복원/멱등 요청·범위/한계는 [ANALYSIS_DASHBOARD.md](ANALYSIS_DASHBOARD.md)를 따른다.

### 수업 요일·시간 (#101)

`course.schedule`은 매주 같은 시간 한 칸이다. `days`는 `mon`~`sun` 중 1~7개(중복 없음), `startTime`·`endTime`은 한국 시각 `HH:MM`으로 30분 단위이며 09:00 이상, 22:00 이하, 시작 < 종료다. 계약(zod)과 `course_schedules` 테이블 CHECK가 같은 규칙을 지킨다. 테이블은 요일을 비트마스크(mon=1 … sun=64), 시각을 자정부터의 분으로 저장하고 수업을 지우면 함께 지워진다. 이 기능 전에 만든 수업은 `schedule: null`이고 학기 기간(`pilot.startsAt/endsAt`)과는 따로 설정한다.
