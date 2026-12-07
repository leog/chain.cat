import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
