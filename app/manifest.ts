import type { MetadataRoute } from "next";

// Opis aplikacji dla przeglądarki (instalacja na ekranie głównym). Bez trybu offline.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Plan Tygodnia",
    short_name: "Plan Tygodnia",
    description: "Trzy najważniejsze sprawy na każdy dzień tygodnia. Dla osób, które pracują na etacie i uczą się wieczorami.",
    lang: "pl",
    start_url: "/",
    display: "standalone",
    background_color: "#12151c",
    theme_color: "#12151c",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
