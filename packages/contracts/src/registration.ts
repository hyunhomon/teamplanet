import { z } from "zod";
import { consentTokenSchema, courseIdSchema, dateTimeSchema, emailSchema, studentIdSchema } from "./api";

// #93: one course QR; students register themselves and the professor confirms each one.
export const joinCodeSchema = consentTokenSchema;
export const joinCodeStatusSchema = z.strictObject({ courseId: courseIdSchema, open: z.boolean(), issuedAt: dateTimeSchema.nullable() });
export const joinCodeIssueResponseSchema = z.strictObject({ joinUrl: z.url(), issuedAt: dateTimeSchema });
export const joinLookupSchema = z.strictObject({ code: joinCodeSchema });
export const joinLookupResponseSchema = z.strictObject({ courseName: z.string() });
/** #94: the submit answer carries the student's personal inquiry link, shown once. */
export const joinResponseSchema = z.strictObject({ courseName: z.string(), inquiryUrl: z.url() });
export const studentNumberSchema = z.string().trim().regex(/^[0-9A-Za-z-]{4,20}$/);
export const registrationInputSchema = z.strictObject({
  code: joinCodeSchema, studentNumber: studentNumberSchema, name: z.string().trim().min(2).max(40),
  department: z.string().trim().min(1).max(60), grade: z.number().int().min(1).max(6), slackEmail: emailSchema,
});
/** Found by the server, decided by the professor: none of them blocks confirmation on its own. */
export const registrationWarningSchema = z.enum([
  "duplicate_number", "duplicate_email", "number_taken", "email_taken", "name_taken", "not_in_roster", "ambiguous_name",
]);
export const registrationSchema = z.strictObject({
  id: z.string().regex(/^registration_[0-9a-f-]{36}$/), studentNumber: z.string(), name: z.string(), department: z.string(),
  grade: z.number().int(), slackEmail: z.string(), submittedAt: dateTimeSchema,
  warnings: z.array(registrationWarningSchema), rosterStudentId: studentIdSchema.nullable(),
});
export const registrationListSchema = z.strictObject({ registrations: z.array(registrationSchema) });
export const registrationIdsSchema = z.strictObject({ ids: z.array(registrationSchema.shape.id).min(1).max(500) });
export const registrationResultSchema = z.strictObject({ confirmed: z.number().int(), discarded: z.number().int() });
export type Registration = z.infer<typeof registrationSchema>;
export type RegistrationWarning = z.infer<typeof registrationWarningSchema>;
