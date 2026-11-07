import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Validation Copilot — AI-Powered Startup Validation",
    short_name: "Validation Copilot",
    start_url: "/en",
    display: "standalone",
    background_color: "#0b0f1a",
    theme_color: "#5c7cfa",
    lang: "en",
    icons: [{ src: "/icon", sizes: "any", type: "image/png" }],
  };
}
