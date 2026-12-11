import { useEffect, useState } from "react";
import { Button } from "./ui";

type Theme = "light" | "dark";

/** Flips the theme the inline script in __root.tsx applied, and remembers the choice. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => { setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light"); }, []);
  if (!theme) return null;
  const next: Theme = theme === "dark" ? "light" : "dark";
  return <Button variant="ghost" className="theme-toggle" aria-pressed={theme === "dark"} onClick={() => {
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("tp-theme", next); } catch { /* private mode: the choice lasts until reload */ }
    setTheme(next);
  }}>{theme === "dark" ? "라이트 모드" : "다크 모드"}</Button>;
}
