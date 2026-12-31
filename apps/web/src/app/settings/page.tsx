"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Theme = "system" | "light" | "dark";

const OPTIONS: { value: Theme; label: string; desc: string; icon: typeof Monitor }[] = [
  { value: "system", label: "Системийн", desc: "Үйлдлийн системийн өнгөний тохиргоог дагана.", icon: Monitor },
  { value: "light", label: "Цагаан", desc: "Үргэлж цагаан горим.", icon: Sun },
  { value: "dark", label: "Хар", desc: "Үргэлж хар горим.", icon: Moon },
];

function apply(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export default function SettingsPage() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    const stored = localStorage.getItem("eduflow-theme");
    const initial: Theme = stored === "light" || stored === "dark" ? stored : "system";
    setTheme(initial);
    apply(initial);
  }, []);

  function choose(next: Theme) {
    setTheme(next);
    localStorage.setItem("eduflow-theme", next);
    apply(next);
  }

  return (
    <main className="min-h-screen">
      <div className="mx-auto max-w-2xl space-y-6 p-6 lg:p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Тохиргоо</h1>
          <p className="mt-1 text-sm text-muted-foreground">Хувийн тохиргоог энд хийнэ.</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Өнгөний горим</CardTitle>
            <CardDescription>
              Анхдагчаар системийн горимоор ажиллана. Сонголт таны төхөөрөмжид хадгалагдана.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => choose(o.value)}
                aria-pressed={theme === o.value}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors",
                  theme === o.value
                    ? "border-primary bg-accent text-accent-foreground"
                    : "hover:border-primary/40",
                )}
              >
                <o.icon className="h-5 w-5 shrink-0" />
                <span className="flex-1">
                  <span className="block text-sm font-medium">{o.label}</span>
                  <span className="block text-sm text-muted-foreground">{o.desc}</span>
                </span>
                {theme === o.value && <span className="text-xs font-medium text-primary">Сонгогдсон</span>}
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
