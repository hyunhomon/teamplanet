import { cloudflareRequest, findQueue, QUEUES, R2_BUCKETS, type CfRequest } from "./cloudflare";

// Idempotent provisioning; existing queue settings/retention/pause state stay intact.
export async function ensureQueues(api: CfRequest) {
  for (const name of QUEUES) {
    if (await findQueue(api, name)) continue;
    await api("/queues", "POST", { queue_name: name });
  }
}
// The Workers bind these buckets; deploying a binding to a missing bucket fails after migrations, so create them first.
export async function ensureBuckets(api: CfRequest) {
  for (const name of R2_BUCKETS) {
    const { buckets } = await api<{ buckets: { name: string }[] }>(`/r2/buckets?name_contains=${encodeURIComponent(name)}`);
    if (!buckets.some(bucket => bucket.name === name)) await api("/r2/buckets", "POST", { name });
  }
}
if (import.meta.main) {
  try {
    const api = cloudflareRequest();
    await ensureQueues(api); await ensureBuckets(api);
    console.log("Production work queue, DLQ and consent document bucket are available; Consumer is deployed before producers.");
  }
  catch (error) { console.error(error instanceof Error ? error.message : "PROVISION_FAILED"); process.exitCode = 1; }
}
