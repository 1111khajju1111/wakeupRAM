import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../store/AuthContext";
import { useTheme } from "../theme/ThemeProvider";
import { OmMark } from "./OmMark";

const NAV_ITEMS = [
  ["/", "nav.home", "01"],
  ["/today", "nav.today", "02"],
  ["/habits", "nav.habits", "03"],
  ["/insights", "nav.insights", "04"],
] as const;

export function AppShell() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { resolvedMode, setMode } = useTheme();
  // A new screen starts at its top, not at the last one's scroll position.
  // (Braces matter: recent Chrome returns a promise from scrollTo, which React
  // would try to call as the effect's cleanup.)
  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, [pathname]);
  const displayName = user?.profile?.display_name || "Ram";

  const item = (path: string, label: string, index: string, className = "") => {
    const active = pathname === path;
    return (
      <Link
        key={path}
        className={`bottom-nav__item ${className} ${active ? "bottom-nav__item--active" : ""}`}
        aria-current={active ? "page" : undefined}
        to={path}
      >
        <span className="bottom-nav__index" aria-hidden="true">{index}</span>
        <span>{label}</span>
      </Link>
    );
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <Link className="brand-mark" to="/" aria-label="Wake Up Ram">
          <span className="brand-mark__glyph"><OmMark /></span>
          <span><strong>WAKE UP</strong><small>RAM</small></span>
        </Link>
        <div className="header-actions">
          <button
            className="icon-button"
            type="button"
            onClick={() => setMode(resolvedMode === "dark" ? "light" : "dark")}
            aria-label={t(resolvedMode === "dark" ? "settings.useLight" : "settings.useDark")}
          >
            {resolvedMode === "dark" ? "L" : "D"}
          </button>
          <Link className="profile-chip" to="/settings" aria-label={t("nav.settings")}>
            <span>{displayName.slice(0, 1).toUpperCase()}</span>
          </Link>
        </div>
      </header>

      <div className="app-shell__content"><Outlet /></div>

      <nav className="bottom-nav" aria-label={t("nav.primary")}>
        {NAV_ITEMS.map(([path, label, index]) => item(path, t(label), index))}
        {item("/assistant", t("nav.assistant"), "+", "bottom-nav__talk")}
      </nav>
    </div>
  );
}
