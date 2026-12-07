import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Basic protection on every page and API response.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" }, // files are only ever treated as what they say they are
          { key: "X-Frame-Options", value: "DENY" }, // no one can show Pantrio inside their own page (clickjacking)
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, // invite codes in the address bar don't leak to other sites
          // Camera (receipts, barcodes, recipe photos) and microphone (voice) for Pantrio itself only; nothing else
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), browsing-topics=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" }, // ignored on http://localhost
        ],
      },
      {
        // The service worker must never be cached by the browser, or updates won't roll out.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
