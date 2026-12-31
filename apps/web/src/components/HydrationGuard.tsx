"use client";

import { useEffect } from "react";

// Edge Copilot/Shopping extensions inject bis_* attributes before React hydrates;
// React then logs a false hydration-mismatch on every div. Filtering the message in
// the dev console is the only reliable client-side fix (the attributes exist before
// React's diff runs, so post-hydration cleanup cannot suppress the warning).
export default function HydrationGuard() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    const origError = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      const first = args[0];
      if (
        typeof first === "string" &&
        first.includes("hydrated but some attributes") &&
        args.some((a) => typeof a === "string" && a.includes("bis_"))
      ) {
        return;
      }
      origError(...args);
    };
  }, []);
  return null;
}
