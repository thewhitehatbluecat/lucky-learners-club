import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Local Learners Club",
    short_name: "LLC Studio",
    description:
      "Playful, 100% local AI notebook studio & follow-along PDF reader with local Ollama and QwenTTS.",
    start_url: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f4fbf6",
    theme_color: "#4aa374",
    icons: [
      {
        src: "/brand/app-icon.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
