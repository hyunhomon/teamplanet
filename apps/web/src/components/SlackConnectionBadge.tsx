import type { SlackConnection } from "@teamplanet/contracts";
import { Badge } from "./ui";

const labels = {
  connected: "연결됨",
  not_connected: "미연결",
  insufficient_scope: "권한 부족",
  revoked: "연결 철회",
};

export function SlackConnectionBadge({ status }: { status: SlackConnection["status"] }) {
  return <Badge tone={status === "connected" ? "success" : "danger"}>{labels[status]}</Badge>;
}
