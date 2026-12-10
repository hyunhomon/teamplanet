import { createRootRoute, HeadContent, Link, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import styles from "../styles/global.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "TeamPlanet" },
    ],
    links: [
      { rel: "icon", href: "/teamplanet.svg", type: "image/svg+xml" },
      { rel: "stylesheet", href: styles },
    ],
  }),
  shellComponent: Document,
  notFoundComponent: () => (
    <main className="auth-card">
      <h1>페이지를 찾을 수 없습니다</h1>
      <Link className="text-link" to="/">홈으로 돌아가기</Link>
    </main>
  ),
});

// Runs before first paint so a dark page never flashes light.
const themeScript = `try{var t=localStorage.getItem("tp-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`;

function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
