import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { colorTokens, type ThemeMode } from "./tokens";

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedMode: "light" | "dark";
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function resolveSystemPreference(): "light" | "dark" {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

interface ThemeProviderProps {
  children: ReactNode;
  /** Comes from the user's stored profile.theme_preference — never hardcoded. */
  initialMode?: ThemeMode;
  /** Account id. A choice made under one account doesn't follow the next sign-in. */
  owner?: string;
  /** Called when the user picks a mode, to save it to the profile. */
  onModeChange?: (mode: ThemeMode) => void;
}

export function ThemeProvider({ children, initialMode = "system", owner, onModeChange }: ThemeProviderProps) {
  // The profile loads after the first render, so until the user picks
  // something here the saved preference must keep winning.
  const [picked, setPicked] = useState<{ owner?: string; mode: ThemeMode } | null>(null);
  const mode = picked && picked.owner === owner ? picked.mode : initialMode;
  const [systemPref, setSystemPref] = useState<"light" | "dark">(resolveSystemPreference());

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (event: MediaQueryListEvent) => setSystemPref(event.matches ? "dark" : "light");
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  const resolvedMode = mode === "system" ? systemPref : mode;

  useEffect(() => {
    const palette = colorTokens[resolvedMode];
    const root = document.documentElement;
    Object.entries(palette).forEach(([key, value]) => {
      root.style.setProperty(`--color-${key}`, value);
    });
    root.dataset.theme = resolvedMode;
  }, [resolvedMode]);

  const value = useMemo(
    () => ({
      mode,
      resolvedMode,
      setMode: (next: ThemeMode) => {
        setPicked({ owner, mode: next });
        onModeChange?.(next);
      },
    }),
    [mode, resolvedMode, owner, onModeChange],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within a ThemeProvider");
  return context;
}
