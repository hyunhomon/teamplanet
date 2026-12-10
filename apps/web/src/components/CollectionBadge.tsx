import type { Team } from "@teamplanet/contracts";
import { Badge } from "./ui";

const labels = { active: "수집 중", inactive: "수집 비활성", paused: "수집 중지" };

/** Collection is off unless it is green: inactive and paused use the danger tone so they stand out. */
export function CollectionBadge({ status }: { status: Team["collectionStatus"] | undefined }) {
  return <Badge tone={status === "active" ? "success" : status ? "danger" : "neutral"}>{status ? labels[status] : "수집 상태 미확인"}</Badge>;
}
