import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pantrio: grocery inventory",
    short_name: "Pantrio",
    description: "Know exactly what groceries you have at home.",
    start_url: "/",
    display: "standalone",
    background_color: "#f5f7f7",
    theme_color: "#14736e",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
