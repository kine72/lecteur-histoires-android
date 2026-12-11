import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "/lecteur-histoires-android/",
  plugins: [VitePWA({
    registerType: "autoUpdate",
    includeAssets: [
      "icons/icon-192.svg",
      "icons/icon-512.svg",
      "icons/icon-192.png",
      "icons/icon-512.png",
      "icons/icon-maskable-512.png",
      "icons/apple-touch-icon.png",
      "libarchive/worker-bundle.js",
      "libarchive/wasm-gen/libarchive.wasm"
    ],
    manifest: {
      name: "Lecteur d'histoires", short_name: "Histoires",
      description: "Lecteur de packs audio hors ligne, complémentaire à Atelier d'histoires.",
      theme_color: "#17221f", background_color: "#18231f",
      display: "fullscreen", orientation: "landscape", start_url: "./", scope: "./",
      icons: [
        { src: "icons/icon-192.svg", sizes: "192x192", type: "image/svg+xml", purpose: "any" },
        { src: "icons/icon-512.svg", sizes: "512x512", type: "image/svg+xml", purpose: "any" },
        { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
      ]
    },
    workbox: {
      globPatterns: ["**/*.{js,css,html,svg,png,webmanifest,wasm}"],
      navigateFallback: "index.html"
    }
  })]
});