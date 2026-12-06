import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { env } from "cloudflare:workers";

export default createServerEntry({
  async fetch(request, opts) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/v1" && !pathname.startsWith("/v1/")) return handler.fetch(request, opts);

    try {
      // Forward the original request and response so cookies, signatures and redirects survive.
      return await env.API.fetch(request);
    } catch {
      return Response.json({ error: { code: "API_UNAVAILABLE" } }, {
        status: 502,
        headers: { "Cache-Control": "no-store" },
      });
    }
  },
});
