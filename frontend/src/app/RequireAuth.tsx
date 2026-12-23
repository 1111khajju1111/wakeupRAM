import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../store/AuthContext";

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, user, lastUser, refreshCurrentUser } = useAuth();
  const location = useLocation();
  const { t } = useTranslation();

  if (lastUser && location.pathname === "/assistant" && (status === "loading" || status === "unreachable")) return <>{children}</>;
  if (status === "loading") {
    return <div className="app-loading" role="status">{t("common.loading")}</div>;
  }
  if (status === "unreachable") {
    return (
      <main className="auth-screen">
        <h1 className="auth-screen__title">{t("common.cantReachTitle")}</h1>
        <p>{t("common.cantReach")}</p>
        <button type="button" className="button" onClick={() => void refreshCurrentUser()}>{t("common.retry")}</button>
      </main>
    );
  }
  if (status === "unauthenticated" || !user) {
    // Where a widget, notification or link was heading survives sign-in.
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (!user.profile?.onboarding_completed && location.pathname !== "/welcome") {
    return <Navigate to="/welcome" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}
