import { defineConfig } from "@playwright/test";

/**
 * End-to-end: the built web app against the real backend and PostgreSQL.
 * Simulated: the AI provider (its labelled deterministic mode), the microphone
 * and the speaker. Emails go to a log file the tests read.
 *
 *   E2E_DATABASE_URL=postgresql+psycopg2://... npm run test:e2e
 * The database must be a throwaway: tests write to it.
 */
const API = "http://localhost:8123";
const WEB = "http://localhost:4173";
if (!process.env.E2E_DATABASE_URL) throw new Error("Set E2E_DATABASE_URL to a throwaway PostgreSQL database.");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  reporter: [["list"]],
  use: {
    baseURL: WEB,
    channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome",
    viewport: { width: 390, height: 844 },
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "bash e2e/backend.sh",
      url: `${API}/health/ready`,
      timeout: 60_000,
      env: {
        ...(process.env as Record<string, string>),
        DATABASE_URL: process.env.E2E_DATABASE_URL,
        CORS_ALLOWED_ORIGINS: WEB,
        FRONTEND_BASE_URL: WEB,
      },
    },
    {
      command: "npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port 4173 --strictPort",
      url: WEB,
      timeout: 90_000,
      env: { ...(process.env as Record<string, string>), VITE_API_BASE_URL: API },
    },
  ],
});
