import { Link, useRouter } from "@tanstack/react-router";
import { useCallback, type ComponentPropsWithoutRef } from "react";

function workspaceDestination(href: string) {
  const url = new URL(href, "https://teamplanet.invalid");
  const to = url.pathname === "/login" || url.pathname === "/signup" || url.pathname === "/password-reset" ? url.pathname : "/workspace";
  return {
    to,
    search: Object.fromEntries(url.searchParams),
    hash: url.hash.slice(1),
  };
}

export function WorkspaceLink({ href, ...props }: Omit<ComponentPropsWithoutRef<"a">, "href"> & { href: string }) {
  return <Link {...props} {...workspaceDestination(href)} activeOptions={{ exact: true, includeHash: true }} />;
}

export function useWorkspaceNavigation() {
  const router = useRouter();
  return useCallback((href: string, replace = false) => {
    if (router.state.location.href === href) return Promise.resolve();
    return router.navigate({ ...workspaceDestination(href), replace, resetScroll: !replace, hashScrollIntoView: !replace });
  }, [router]);
}
