import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_professor/login")({
  head: () => ({ meta: [{ title: "교수 로그인 · TeamPlanet" }] }),
});
