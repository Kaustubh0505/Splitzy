"use client";
import { useEffect, useState } from "react";

type Appearance = "system" | "light" | "dark";
export function AppearanceSelector() {
  const [value, setValue] = useState<Appearance>("system");
  useEffect(() => {
    const sync = () => {
      try {
        const stored = localStorage.getItem("splitzy-appearance");
        setValue(stored === "light" || stored === "dark" ? stored : "system");
      } catch {
        setValue("system");
      }
    };
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function change(next: Appearance) {
    setValue(next);
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
    try {
      if (next === "system") localStorage.removeItem("splitzy-appearance");
      else localStorage.setItem("splitzy-appearance", next);
    } catch {
      /* The selection still applies for this visit. */
    }
  }
  return (
    <label className="appearance-selector">
      Appearance
      <select
        value={value}
        onChange={(e) => change(e.target.value as Appearance)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
