import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components is off on purpose: it forbids `export const dynamic` and
  // `runtime` in route files and forces Suspense around every request-time read.
  // This app is request-time by nature (live recording, per-id notes pages).
  // partialPrefetching requires cacheComponents, so it is off too.
  cacheComponents: false,
  reactCompiler: true,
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
