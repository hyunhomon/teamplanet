import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_professor/signup")({
  head: () => ({ meta: [{ title: "교수 회원가입 · TeamPlanet" }] }),
});
