import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ command, mode }) => {
  const apiUrl = loadEnv(mode, process.cwd(), "VITE_").VITE_API_BASE_URL;
  if (command === "build" && !apiUrl) {
    // Without it the app loads and then every request fails.
    throw new Error("VITE_API_BASE_URL is not set. See frontend/.env.example.");
  }
  return {
    plugins: [react()],
    server: { port: 5173 },
    // Source maps would ship inside the APK and the public site.
    build: { outDir: "dist", sourcemap: false },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      globals: true,
      include: ["src/**/*.test.{ts,tsx}"],
      env: { VITE_API_BASE_URL: "https://api.example.test" },
      restoreMocks: true,
    },
  };
});
