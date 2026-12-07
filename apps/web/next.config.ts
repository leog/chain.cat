import type { NextConfig } from "next";

// The key lives in this page's storage, so the page loads nothing from elsewhere, talks to
// nobody else and cannot be framed. Inline scripts stay allowed: Next.js needs them without
// per-request nonces, and nonces would give up static rendering.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  headers: async () => [
    {
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "X-Content-Type-Options", value: "nosniff" },
        // Sign-in and confirmation links carry tokens in the address: never pass it on.
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],
  cacheComponents: true,
  partialPrefetching: true,
  transpilePackages: ["@chain/core", "@chain/server"],
  // NIP-05: other Nostr software looks names up at this fixed path.
  rewrites: async () => [
    { source: "/.well-known/nostr.json", destination: "/api/nostr.json" },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
