import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ProfessorInquiries from "../apps/web/src/components/ProfessorInquiries";
import StudentInquiries from "../apps/web/src/components/StudentInquiries";
import { courses } from "@teamplanet/contracts/fixtures";
test("professor inquiry UI offers explicit n with no default; student surface has no assessment or attachment controls", () => {
  const professor = renderToStaticMarkup(createElement(ProfessorInquiries, { courseId: courses[0]!.id }));
  expect(professor).toContain('type="number"'); expect(professor).toContain('value=""');
  expect(professor).toContain("문의 기한 저장"); expect(professor).toContain("보관 기간을 저장해야 학생이 문의를 보낼 수 있습니다");
  const student = renderToStaticMarkup(createElement(StudentInquiries));
  expect(student).toContain("본인 웹 문의"); expect(student).toContain("개인 링크를 공유하지 마세요");
  expect(student).not.toContain('type="file"'); expect(student).toContain("새로고침");
});
