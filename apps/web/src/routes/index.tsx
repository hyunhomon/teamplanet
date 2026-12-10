import { createFileRoute } from "@tanstack/react-router";
import LandingPage from "../components/LandingPage";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [{ name: "description", content: "Slack의 팀 대화를 바탕으로 프로젝트 피드백을 준비하세요." }],
  }),
  component: LandingPage,
});
