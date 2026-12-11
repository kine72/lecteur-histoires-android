import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  timeout: 30000,
  use: {
    baseURL: "http://localhost:4173/lecteur-histoires-android/",
    viewport: { width: 900, height: 500 },
    launchOptions: {
      args: ["--autoplay-policy=no-user-gesture-required"],
      // En local, on peut pointer vers un Chrome déjà installé.
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    }
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    // Moteur de Safari, avec l'écran et l'identité d'un iPhone (paysage). Pas de vrai iPhone ici.
    ...(process.env.CHROME_PATH ? [] : [{
      name: "iphone-webkit",
      use: { ...devices["iPhone 13 landscape"], browserName: "webkit", launchOptions: {} }
    }])
  ],
  webServer: {
    command: "npm run build && npx vite preview --port 4173 --strictPort",
    url: "http://localhost:4173/lecteur-histoires-android/",
    reuseExistingServer: !process.env.CI,
    timeout: 120000
  }
});
