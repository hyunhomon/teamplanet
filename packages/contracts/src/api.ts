import { z } from "zod";

// Public IDs are opaque, resource-prefixed UUIDv4 values, never Slack IDs or emails.
const id = (prefix: string) => z.string().regex(new RegExp(
  `^${prefix}_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`,
));
export const professorIdSchema = id("prof");
export const courseIdSchema = id("course");
export const teamIdSchema = id("team");
export const studentIdSchema = id("student");
export const workspaceIdSchema = id("workspace");
export const challengeIdSchema = id("challenge");
export const requestIdSchema = id("request");
export const slackTeamIdSchema = z.string().regex(/^T[A-Z0-9]{8,}$/);
export const slackUserIdSchema = z.string().regex(/^[UW][A-Z0-9]{8,}$/);
export const slackChannelIdSchema = z.string().regex(/^C[A-Z0-9]{8,}$/);
// Exactly UTC with milliseconds. SQLite timestamps are epoch milliseconds.
export const dateTimeSchema = z.iso.datetime({ precision: 3 });
const nameSchema = z.string().trim().min(1).max(200);
const versionSchema = z.string().trim().min(1).max(100);
export const emailSchema = z.email().max(254).transform(value => value.toLowerCase());

export const professorSchema = z.strictObject({
  id: professorIdSchema, email: emailSchema, createdAt: dateTimeSchema,
});
// #101: one weekly meeting slot in Korea time, on 30-minute steps between 09:00 and 22:00. null means not set yet.
export const weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const weekdaySchema = z.enum(weekdays);
export const courseScheduleWindow = { first: "09:00", last: "22:00", stepMinutes: 30 } as const;
const clockSchema = z.string().regex(/^([01]\d|2[0-3]):(00|30)$/, "30분 단위 시각(HH:MM)으로 입력하세요.");
export const clockMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
export const courseScheduleSchema = z.strictObject({
  days: z.array(weekdaySchema).min(1).max(7), startTime: clockSchema, endTime: clockSchema,
}).superRefine((value, context) => {
  if (new Set(value.days).size !== value.days.length) context.addIssue({ code: "custom", path: ["days"], message: "요일이 중복되었습니다." });
  const start = clockMinutes(value.startTime), end = clockMinutes(value.endTime);
  if (start < clockMinutes(courseScheduleWindow.first) || end > clockMinutes(courseScheduleWindow.last) || start >= end) {
    context.addIssue({ code: "custom", path: ["endTime"], message: "수업 시간은 09:00~22:00 안에서 시작보다 늦게 끝나야 합니다." });
  }
});
export const courseSchema = z.strictObject({
  id: courseIdSchema, professorId: professorIdSchema, name: nameSchema, createdAt: dateTimeSchema,
  schedule: courseScheduleSchema.nullable(),
});
export const workspaceSchema = z.strictObject({
  id: workspaceIdSchema, slackTeamId: slackTeamIdSchema, createdAt: dateTimeSchema,
});
export const collectionStatusSchema = z.enum(["inactive", "active", "paused"]);
export const teamSchema = z.strictObject({
  id: teamIdSchema, courseId: courseIdSchema, workspaceId: workspaceIdSchema,
  channelId: slackChannelIdSchema, name: nameSchema, collectionStatus: collectionStatusSchema,
});
export const studentSchema = z.strictObject({
  id: studentIdSchema, courseId: courseIdSchema, displayName: nameSchema, createdAt: dateTimeSchema,
  // #93: filled when the student registers through the course QR; null for names a professor typed or imported.
  studentNumber: z.string().nullable(), department: z.string().nullable(), grade: z.number().int().nullable(), slackEmail: z.string().nullable(),
});
export const teamMemberSchema = z.strictObject({
  teamId: teamIdSchema, studentId: studentIdSchema, courseId: courseIdSchema,
  // null until the student's Slack account is linked; placement no longer waits for it.
  workspaceId: workspaceIdSchema, slackUserId: slackUserIdSchema.nullable(),
});

export const otpRequestSchema = z.strictObject({ email: emailSchema });
export const otpRequestResponseSchema = z.strictObject({
  challengeId: challengeIdSchema, expiresAt: dateTimeSchema, resendAvailableAt: dateTimeSchema,
  delivery: z.literal("local_log").optional(),
});
export const otpVerifySchema = z.strictObject({
  challengeId: challengeIdSchema, code: z.string().regex(/^\d{6}$/),
});
export const professorPasswordMinLength = 15;
export const professorPasswordMaxLength = 128;
const passwordInputSchema = z.string().min(1).max(professorPasswordMaxLength);
export const passwordLoginSchema = z.strictObject({ email: emailSchema, password: passwordInputSchema });
export const passwordSetupPurposeSchema = z.enum(["signup", "reset"]);
export type PasswordSetupPurpose = z.infer<typeof passwordSetupPurposeSchema>;
export const passwordOtpVerifySchema = otpVerifySchema.extend({ purpose: passwordSetupPurposeSchema });
const passwordSetupTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const passwordOtpVerifyResponseSchema = z.strictObject({
  setupToken: passwordSetupTokenSchema, expiresAt: dateTimeSchema,
});
export const passwordSetupSchema = z.strictObject({
  setupToken: passwordSetupTokenSchema, password: passwordInputSchema.min(professorPasswordMinLength),
});
export const passwordSetupResponseSchema = z.strictObject({ passwordSet: z.literal(true) });
export const sessionResponseSchema = z.strictObject({ professor: professorSchema, expiresAt: dateTimeSchema });
export const logoutResponseSchema = z.strictObject({ loggedOut: z.literal(true) });
export const createCourseSchema = z.strictObject({ name: nameSchema, schedule: courseScheduleSchema.nullable().optional() });
export const updateCourseScheduleSchema = z.strictObject({ schedule: courseScheduleSchema.nullable() });
export const createStudentSchema = z.strictObject({ displayName: nameSchema });
// #7: with channelId the server adopts that existing public channel; without it, it creates `teamplanet-{course}-{team}`.
export const createTeamSchema = z.strictObject({
  courseId: courseIdSchema, workspaceId: workspaceIdSchema, channelId: slackChannelIdSchema.optional(), name: nameSchema,
});
export const setTeamMemberSchema = z.strictObject({
  workspaceId: workspaceIdSchema, slackUserId: slackUserIdSchema.optional(),
});
/** Links a placed or unplaced student to a Slack account of the workspace, separately from team placement. */
export const linkStudentSlackSchema = z.strictObject({ workspaceId: workspaceIdSchema, slackUserId: slackUserIdSchema });
export const studentSlackLinkSchema = z.strictObject({ studentId: studentIdSchema, workspaceId: workspaceIdSchema, slackUserId: slackUserIdSchema });
export const inviteTeamSchema = z.strictObject({ studentId: studentIdSchema });
export const inviteTeamResponseSchema = z.strictObject({
  teamId: teamIdSchema, studentId: studentIdSchema,
  status: z.enum(["invited", "already_member", "manual_invite_required"]),
});
export const consentStatusSchema = z.enum(["pending", "granted", "declined", "withdrawn"]);
// #8: evidenceRef is an opaque paper-form reference (no personal data), required by the server for `granted`.
export const setConsentSchema = z.strictObject({
  status: z.enum(["granted", "declined", "withdrawn"]), version: versionSchema,
  evidenceRef: z.string().trim().min(1).max(100).optional(),
});
export const consentSchema = z.strictObject({
  courseId: courseIdSchema, teamId: teamIdSchema.nullable(), studentId: studentIdSchema, status: consentStatusSchema,
  version: versionSchema, recordedAt: dateTimeSchema,
});
/** #94: every course uses the one paper form "test"; the screen no longer asks for a version. */
export const consentFormVersion = "test";
// #8 course pilot settings. The version must be operator-approved (consent_policies) before consents or activation.
export const coursePilotSchema = z.strictObject({ consentVersion: versionSchema, startsAt: dateTimeSchema.optional(), endsAt: dateTimeSchema })
  .refine(v => !v.startsAt || v.startsAt < v.endsAt, { path: ["endsAt"], message: "종료일은 시작일보다 뒤여야 합니다." });
export const coursePilotResponseSchema = z.strictObject({
  courseId: courseIdSchema, professorEmail: emailSchema, startsAt: dateTimeSchema.nullable(), consentVersion: versionSchema.nullable(), endsAt: dateTimeSchema.nullable(), policyApproved: z.boolean(),
});
// Personal tokens (course QR code, a student's inquiry link) travel in the URL fragment and request bodies only.
export const consentTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** #94: a signed paper consent PDF and the grants it backs. */
export const consentDocumentSchema = z.strictObject({
  id: z.string().regex(/^consent_document_[0-9a-f-]{36}$/), fileName: z.string(), size: z.number().int(), uploadedAt: dateTimeSchema, studentCount: z.number().int(),
});
export const consentDocumentListSchema = z.strictObject({ documents: z.array(consentDocumentSchema) });
export const consentDocumentStudentsSchema = z.array(studentIdSchema).min(1).max(500);
export const activateTeamSchema = z.strictObject({});
export const activateTeamResponseSchema = z.strictObject({
  teamId: teamIdSchema, collectionStatus: z.literal("active"), activatedAt: dateTimeSchema,
});
export const deactivateTeamSchema = z.strictObject({});
export const collectionEndReasonSchema = z.enum([
  "professor", "consent_changed", "policy_changed", "unknown_participant", "member_left", "bot_removed", "slack_revoked", "course_ended",
]);
export const collectionStatusResponseSchema = z.strictObject({
  teamId: teamIdSchema, collectionStatus: collectionStatusSchema,
  windows: z.array(z.strictObject({ startedAt: dateTimeSchema, endedAt: dateTimeSchema.nullable(), endReason: collectionEndReasonSchema.nullable() })),
});
export const courseListResponseSchema = z.strictObject({ courses: z.array(courseSchema) });
export const teamListResponseSchema = z.strictObject({ teams: z.array(teamSchema) });
export const studentListResponseSchema = z.strictObject({ students: z.array(studentSchema) });
export const teamMemberListResponseSchema = z.strictObject({ members: z.array(teamMemberSchema) });
export const consentListResponseSchema = z.strictObject({ consents: z.array(consentSchema) });
// #6: what a professor needs to see about the pilot workspace. Never carries tokens or Slack secrets.
export const slackConnectionSchema = z.strictObject({
  status: z.enum(["not_connected", "connected", "insufficient_scope", "revoked"]),
  workspace: z.strictObject({
    id: workspaceIdSchema, slackTeamId: slackTeamIdSchema, name: nameSchema, installedAt: dateTimeSchema,
  }).nullable(),
  missingScopes: z.array(z.string()),
});
// Active people in the connected workspace, for choosing and name-matching student accounts. Names only, no emails.
export const slackUserListResponseSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  users: z.array(z.strictObject({ id: slackUserIdSchema, displayName: z.string().max(200), realName: z.string().max(200) })),
});
// Result the OAuth callback appends to its redirect back to the web app: `/workspace?slack=<outcome>`.
export const slackInstallOutcomeSchema = z.enum([
  "installed", "reinstalled", "insufficient_scope", "cancelled", "invalid_state", "workspace_mismatch", "failed",
]);
// #7: live channel membership. `complete` is necessary, not sufficient, for activation (#8 adds consent/policy checks).
export const teamMembershipSchema = z.strictObject({
  teamId: teamIdSchema, checkedAt: dateTimeSchema, botInChannel: z.boolean(),
  members: z.array(z.strictObject({ studentId: studentIdSchema, slackUserId: slackUserIdSchema, inChannel: z.boolean() })),
  unmappedChannelMembers: z.array(slackUserIdSchema),
  complete: z.boolean(),
});
export const teamParamsSchema = z.strictObject({ teamId: teamIdSchema });
/** DELETE /teams/:teamId: only an unused team (no students, consent or collection records) can be deleted. */
export const deleteTeamResponseSchema = z.strictObject({ teamId: teamIdSchema, deleted: z.literal(true) });
export const deleteStudentResponseSchema = z.strictObject({ studentId: studentIdSchema, deleted: z.literal(true) });
export const deleteCourseResponseSchema = z.strictObject({ courseId: courseIdSchema, deleted: z.literal(true) });
export const removeTeamMemberResponseSchema = z.strictObject({ teamId: teamIdSchema, studentId: studentIdSchema, removed: z.literal(true) });
export const courseParamsSchema = z.strictObject({ courseId: courseIdSchema });
export const teamStudentParamsSchema = z.strictObject({ teamId: teamIdSchema, studentId: studentIdSchema });

export const apiErrorCodes = [
  "VALIDATION_ERROR", "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "CONFLICT",
  "OTP_INVALID", "OTP_EXPIRED", "PASSWORD_SETUP_EXPIRED", "INVALID_CREDENTIALS", "RATE_LIMITED", "CONSENT_REQUIRED",
  "CHANNEL_MEMBERSHIP_REQUIRED", "POLICY_NOT_APPROVED", "EMAIL_DELIVERY_UNAVAILABLE", "SLACK_UNAVAILABLE", "INTERNAL_SERVER_ERROR",
] as const;
export const apiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.enum(apiErrorCodes), message: z.string().min(1), requestId: requestIdSchema,
    retryable: z.boolean(),
    issues: z.array(z.strictObject({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })).optional(),
    retryAfterSeconds: z.number().int().nonnegative().optional(),
  }),
});

export type Professor = z.infer<typeof professorSchema>;
export type Course = z.infer<typeof courseSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;
export type Team = z.infer<typeof teamSchema>;
export type Student = z.infer<typeof studentSchema>;
export type TeamMember = z.infer<typeof teamMemberSchema>;
export type OtpRequest = z.infer<typeof otpRequestSchema>;
export type OtpRequestResponse = z.infer<typeof otpRequestResponseSchema>;
export type OtpVerify = z.infer<typeof otpVerifySchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;
export type CreateCourse = z.infer<typeof createCourseSchema>;
export type CourseSchedule = z.infer<typeof courseScheduleSchema>;
export type Weekday = z.infer<typeof weekdaySchema>;
export type UpdateCourseSchedule = z.infer<typeof updateCourseScheduleSchema>;
export type CreateStudent = z.infer<typeof createStudentSchema>;
export type CreateTeam = z.infer<typeof createTeamSchema>;
export type SetTeamMember = z.infer<typeof setTeamMemberSchema>;
export type LinkStudentSlack = z.infer<typeof linkStudentSlackSchema>;
export type StudentSlackLink = z.infer<typeof studentSlackLinkSchema>;
export type InviteTeam = z.infer<typeof inviteTeamSchema>;
export type InviteTeamResponse = z.infer<typeof inviteTeamResponseSchema>;
export type DeleteTeamResponse = z.infer<typeof deleteTeamResponseSchema>;
export type DeleteStudentResponse = z.infer<typeof deleteStudentResponseSchema>;
export type DeleteCourseResponse = z.infer<typeof deleteCourseResponseSchema>;
export type RemoveTeamMemberResponse = z.infer<typeof removeTeamMemberResponseSchema>;
export type SetConsent = z.infer<typeof setConsentSchema>;
export type Consent = z.infer<typeof consentSchema>;
export type ActivateTeam = z.infer<typeof activateTeamSchema>;
export type ActivateTeamResponse = z.infer<typeof activateTeamResponseSchema>;
export type CourseListResponse = z.infer<typeof courseListResponseSchema>;
export type TeamListResponse = z.infer<typeof teamListResponseSchema>;
export type StudentListResponse = z.infer<typeof studentListResponseSchema>;
export type TeamMemberListResponse = z.infer<typeof teamMemberListResponseSchema>;
export type ConsentListResponse = z.infer<typeof consentListResponseSchema>;
export type SlackConnection = z.infer<typeof slackConnectionSchema>;
export type SlackUser = z.infer<typeof slackUserListResponseSchema>["users"][number];
export type SlackInstallOutcome = z.infer<typeof slackInstallOutcomeSchema>;
export type TeamMembership = z.infer<typeof teamMembershipSchema>;
export type CoursePilot = z.infer<typeof coursePilotSchema>;
export type CoursePilotResponse = z.infer<typeof coursePilotResponseSchema>;
export type ConsentDocument = z.infer<typeof consentDocumentSchema>;
export type CollectionStatusResponse = z.infer<typeof collectionStatusResponseSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
export type ApiErrorCode = ApiError["error"]["code"];

export const apiErrorStatus = {
  VALIDATION_ERROR: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409,
  OTP_INVALID: 401, OTP_EXPIRED: 401, PASSWORD_SETUP_EXPIRED: 401, INVALID_CREDENTIALS: 401, RATE_LIMITED: 429, CONSENT_REQUIRED: 409,
  CHANNEL_MEMBERSHIP_REQUIRED: 409, POLICY_NOT_APPROVED: 409, EMAIL_DELIVERY_UNAVAILABLE: 503, SLACK_UNAVAILABLE: 503, INTERNAL_SERVER_ERROR: 500,
} as const satisfies Record<ApiErrorCode, number>;
