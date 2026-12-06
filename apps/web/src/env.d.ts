declare namespace Cloudflare {
  interface Env {
    API: { fetch(request: Request): Promise<Response> };
  }
}
