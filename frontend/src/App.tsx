import { useCallback, useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AssistantScreen } from "./assistant/AssistantScreen";
import { VoiceSettingsScreen } from "./assistant/VoiceSettingsScreen";
import { AndroidBackButton } from "./app/AndroidBackButton";
import { AppShell } from "./app/AppShell";
import { RequestErrorToast } from "./app/RequestErrorToast";
import { RequireAuth } from "./app/RequireAuth";
import { SessionEffects } from "./app/SessionEffects";
import { DeleteAccountScreen } from "./features/account/DeleteAccountScreen";
import { ForgotPasswordScreen } from "./features/account/ForgotPasswordScreen";
import { PrivacyScreen, TermsScreen } from "./features/account/LegalScreens";
import { ResetPasswordScreen } from "./features/account/ResetPasswordScreen";
import { VerifyEmailScreen } from "./features/account/VerifyEmailScreen";
import { LoginScreen } from "./features/auth/LoginScreen";
import { RegisterScreen } from "./features/auth/RegisterScreen";
import { CountdownsScreen } from "./features/countdowns/CountdownsScreen";
import { HomeScreen } from "./features/dashboard/HomeScreen";
import { FinanceScreen } from "./features/finance/FinanceScreen";
import { GoalsScreen } from "./features/goals/GoalsScreen";
import { HabitsScreen } from "./features/habits/HabitsScreen";
import { HealthScreen } from "./features/health/HealthScreen";
import { InsightsScreen } from "./features/insights/InsightsScreen";
import { MemoryScreen } from "./features/memory/MemoryScreen";
import { NotificationsScreen } from "./features/notifications/NotificationsScreen";
import { WelcomeScreen } from "./features/onboarding/WelcomeScreen";
import { SettingsScreen } from "./features/settings/SettingsScreen";
import { SmokingScreen } from "./features/smoking/SmokingScreen";
import { CallScreen } from "./features/talk/CallScreen";
import { TalkScreen } from "./features/talk/TalkScreen";
import { TodayScreen } from "./features/today/TodayScreen";
import { userApi } from "./services/domainApi";
import { AuthProvider, useAuth } from "./store/AuthContext";
import { ThemeProvider } from "./theme/ThemeProvider";
import type { ThemeMode } from "./theme/tokens";
import "./i18n";
import "./app/global.css";

function ProfileSyncedProviders({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const language = user?.profile?.preferred_language;

  useEffect(() => {
    if (language) void i18n.changeLanguage(language);
  }, [language, i18n]);

  const userId = user?.id;
  const saveMode = useCallback(
    (mode: ThemeMode) => {
      if (userId) void userApi.updateProfile({ theme_preference: mode }).catch(() => undefined);
    },
    [userId],
  );

  return (
    <ThemeProvider owner={userId} initialMode={user?.profile?.theme_preference ?? "system"} onModeChange={saveMode}>
      {children}
    </ThemeProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ProfileSyncedProviders>
        <BrowserRouter>
          <AndroidBackButton />
          <SessionEffects />
          <RequestErrorToast />
          <Routes>
            {/* Signed out. Google Play needs the last three to open without an account. */}
            <Route path="/login" element={<LoginScreen />} />
            <Route path="/register" element={<RegisterScreen />} />
            <Route path="/forgot-password" element={<ForgotPasswordScreen />} />
            <Route path="/reset-password" element={<ResetPasswordScreen />} />
            <Route path="/verify-email" element={<VerifyEmailScreen />} />
            <Route path="/delete-account" element={<DeleteAccountScreen />} />
            <Route path="/privacy" element={<PrivacyScreen />} />
            <Route path="/terms" element={<TermsScreen />} />

            <Route path="/welcome" element={<RequireAuth><WelcomeScreen /></RequireAuth>} />
            <Route element={<RequireAuth><AppShell /></RequireAuth>}>
              <Route path="/" element={<HomeScreen />} />
              <Route path="/today" element={<TodayScreen />} />
              <Route path="/goals" element={<GoalsScreen />} />
              <Route path="/habits" element={<HabitsScreen />} />
              <Route path="/talk" element={<TalkScreen />} />
              <Route path="/assistant" element={<AssistantScreen />} />
              <Route path="/assistant/settings" element={<VoiceSettingsScreen />} />
              <Route path="/call" element={<CallScreen />} />
              <Route path="/health" element={<HealthScreen />} />
              <Route path="/smoking" element={<SmokingScreen />} />
              <Route path="/money" element={<FinanceScreen />} />
              <Route path="/countdowns" element={<CountdownsScreen />} />
              <Route path="/notifications" element={<NotificationsScreen />} />
              <Route path="/insights" element={<InsightsScreen />} />
              <Route path="/memory" element={<MemoryScreen />} />
              <Route path="/settings" element={<SettingsScreen />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ProfileSyncedProviders>
    </AuthProvider>
  );
}
