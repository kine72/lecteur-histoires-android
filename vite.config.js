import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "./",
  plugins: [VitePWA({
    registerType: "autoUpdate",
    includeAssets: ["icons/icon-192.svg", "icons/icon-512.svg"],
    manifest: {
      name: "Lecteur d'histoires", short_name: "Histoires",
      description: "Lecteur de packs audio hors ligne, complémentaire à Atelier d'histoires.",
      theme_color: "#17221f", background_color: "#f4f1e8",
      display: "standalone", orientation: "portrait", start_url: "./", scope: "./",
      icons: [
        { src: "icons/icon-192.svg", sizes: "192x192", type: "image/svg+xml", purpose: "any" },
        { src: "icons/icon-512.svg", sizes: "512x512", type: "image/svg+xml", purpose: "any" }
      ]
    },
    workbox: { globPatterns: ["**/*.{js,css,html,svg,webmanifest}"], navigateFallback: "index.html" }
  })]
});