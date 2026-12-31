"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Theme = "system" | "light" | "dark";

// Theme choice: system (default) / light / dark. Persists in localStorage.
// "system" follows prefers-color-scheme live. Applied via `.dark` on <html>.
function apply(theme: Theme) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const dark = theme === "dark" || (theme === "system" && mq.matches);
  document.documentElement.classList.toggle("dark", dark);
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    const stored = localStorage.getItem("eduflow-theme");
    const initial: Theme = stored === "light" || stored === "dark" ? stored : "system";
    setTheme(initial);
    apply(initial);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const cur = localStorage.getItem("eduflow-theme");
      if (cur !== "light" && cur !== "dark") apply("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  function cycle() {
    const order: Theme[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(theme) + 1) % order.length]!;
    setTheme(next);
    localStorage.setItem("eduflow-theme", next);
    apply(next);
  }

  const label = theme === "system" ? "Системийн горим" : theme === "light" ? "Цагаан горим" : "Хар горим";
  const Icon = theme === "system" ? Monitor : theme === "light" ? Sun : Moon;

  return (
    <button
      type="button"
      aria-label={`${label} — дарж солино`}
      title={`${label} — дарж солино`}
      className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      onClick={cycle}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
