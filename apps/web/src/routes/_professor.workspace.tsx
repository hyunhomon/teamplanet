import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_professor/workspace")({
  head: () => ({ meta: [{ title: "교수 워크스페이스 · TeamPlanet" }] }),
});
