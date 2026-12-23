import type { CapacitorConfig } from "@capacitor/cli";

// appId is permanent once the app is on Google Play.
const config: CapacitorConfig = {
  appId: "com.wakeupram.app",
  appName: "Wake Up Ram",
  // The bundle built by `npm run build` ships inside the app. No `server.url`:
  // the app must not depend on a hosted copy of itself.
  webDir: "dist",
  // The web origin on Android is https://localhost (Capacitor's default). The
  // backend's CORS_ALLOWED_ORIGINS has to list it.
  android: {
    allowMixedContent: false,
    backgroundColor: "#0A0A0A",
  },
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_stat_wake_up_ram",
      iconColor: "#0A0A0A",
    },
  },
};

export default config;
