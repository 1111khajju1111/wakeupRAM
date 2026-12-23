import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../store/AuthContext";
import { insightsApi, todayApi } from "../../services/domainApi";
import { HeyRam, isAndroid, type HeyRamStatus } from "../../services/native";
import type { Insight, TodayView } from "../../types/domain";

/** Whole days on the calendar, not 24-hour periods: tomorrow morning is 1. */
function daysUntil(target: string, now: Date): number {
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.max(0, Math.round((day(new Date(target)) - day(now)) / 86_400_000));
}

type LoadState = "loading" | "loaded" | "error";

const MODULES = [
  ["/health", "nav.health"],
  ["/money", "nav.money"],
  ["/smoking", "nav.smoking"],
  ["/notifications", "nav.notifications"],
  ["/memory", "nav.memory"],
  ["/talk", "nav.chat"],
] as const;

export function HomeScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const [today, setToday] = useState<TodayView | null>(null);
  const [insight, setInsight] = useState<Insight | null>(null);
  const [thanked, setThanked] = useState(false);
  const [voice, setVoice] = useState<HeyRamStatus | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const loadToday = useCallback(async () => {
    try { setToday(await todayApi.get()); setLoadState("loaded"); }
    catch { setLoadState("error"); }
    // Extras: the screen is complete without them.
    void insightsApi.today().then(setInsight, () => undefined);
    if (isAndroid()) void HeyRam.status().then(setVoice, () => undefined);
  }, []);

  async function rate(helpful: boolean) {
    if (!insight) return;
    try { await insightsApi.feedback(insight.key, helpful); setThanked(true); }
    catch { /* the buttons stay, to try again */ }
  }

  useEffect(() => {
    void loadToday();

    const handleRefresh = () => void loadToday();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void loadToday();
    };

    window.addEventListener("focus", handleRefresh);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("focus", handleRefresh);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadToday]);

  const displayName = user?.profile?.display_name || "Ram";
  const hour = now.getHours();
  const greeting = hour < 12 ? t("home.goodMorning") : hour < 18 ? t("home.goodAfternoon") : t("home.goodEvening");
  const completion = useMemo(() => {
    if (!today) return 0;
    const total = today.habits_due_today.length;
    return total ? Math.round((today.habits_due_today.filter(h => h.completed_today).length / total) * 100) : 0;
  }, [today]);

  return (
    <main className="home-screen">
      <section className="hero-panel">
        <div className="hero-panel__top"><span>{greeting}</span><span className="mono">{now.toLocaleDateString(undefined, { weekday: "short", day: "2-digit", month: "short" }).toUpperCase()}</span></div>
        <h1>{displayName}<span>.</span></h1>
        <div className="hero-panel__clock">{now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</div>
        <p>Build the man. <strong>One day at a time.</strong></p>
      </section>

      <section className="mission-command" aria-label={t("home.todaysMission")}>
        <div className="section-label"><span>01 / TODAY</span>{loadState === "loaded" && <span className="status-dot">LIVE</span>}</div>
        {loadState === "loading" && <div className="skeleton-line" />}
        {loadState === "error" && <div className="state-row">{t("common.somethingWentWrong")} <button type="button" onClick={() => { setLoadState("loading"); void loadToday(); }}>{t("common.retry")}</button></div>}
        {loadState === "loaded" && today?.mission ? (
          <button className="mission-command__body" type="button" onClick={() => navigate("/today")}>
            <span className="mission-command__index">MISSION</span>
            <strong>{today.mission.title}</strong>
            {today.mission.description && <span>{today.mission.description}</span>}
            <i>→</i>
          </button>
        ) : loadState === "loaded" ? (
          <div className="state-row state-row--action">
            <span>{t("home.noMissionYet")}</span>
            <button type="button" onClick={() => navigate("/today")}>
              {t("today.setMission")} →
            </button>
          </div>
        ) : null}
      </section>

      <section className="dashboard-grid">
        <Link className="data-card data-card--large" to="/habits">
          <div className="section-label"><span>02 / HABITS</span><span>{completion}%</span></div>
          <div className="metric">{today?.habits_due_today.length ?? 0}</div>
          <p>{t("home.habitsToday")}</p>
          <div className="progress-track"><span style={{ width: `${completion}%` }} /></div>
        </Link>
        <Link className="data-card" to="/goals">
          <span className="card-index">03</span><strong>{today?.active_goals_count ?? 0}</strong><p>{t("home.activeGoals")}</p>
        </Link>
        <Link className="data-card" to="/countdowns">
          <span className="card-index">04</span>
          <strong>{today?.active_countdown ? daysUntil(today.active_countdown.target_datetime, now) : "–"}</strong>
          <p>{today?.active_countdown ? t("home.daysUntil", { title: today.active_countdown.title }) : t("home.countdown")}</p>
        </Link>
      </section>

      {insight && (
        <section className="insight-panel" aria-label={t("home.insight")}>
          <div className="section-label"><span>{t("home.insight")}</span>
            <span>{insight.basis === "known" ? t("home.counted") : t("home.pattern", { percent: insight.confidence_percent })}</span></div>
          <p>{insight.observation}</p>
          <p><strong>{insight.suggestion}</strong></p>
          {thanked ? <p className="panel-note" role="status">{t("home.thanks")}</p> : (
            <div className="button-row">
              <button type="button" className="button-small" onClick={() => void rate(true)}>{t("home.helpful")}</button>
              <button type="button" className="button-small" onClick={() => void rate(false)}>{t("home.notHelpful")}</button>
            </div>
          )}
        </section>
      )}

      <section className="talk-panel">
        <div><span className="section-label">{voice ? `${t(voice.listening ? "home.listening" : "home.tapOnly")} / ${t(voice.enrolled ? (voice.verifyVoice ? "home.voiceOn" : "home.voiceOff") : "home.voiceNone")}` : "RAM CORE"}</span><h2>{t("home.talkToRam")}</h2><p>{t("home.talkDescription")}</p></div>
        <button type="button" onClick={() => navigate("/assistant")} aria-label={t("home.talkToRam")}><span>→</span></button>
      </section>

      <section className="module-index">
        <div className="section-label"><span>05 / CONTROL ROOM</span><span>OPEN</span></div>
        <div className="module-links">
          {MODULES.map(([path, label]) => (
            <Link key={path} to={path}><span aria-hidden="true">{t(label).slice(0, 1)}</span>{t(label)}</Link>
          ))}
        </div>
      </section>
    </main>
  );
}
