import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  // Baked in like the rewrite, for the server-side first fetch (src/lib/prefetch.ts); the runtime image has no API_URL.
  env: { API_URL: apiUrl },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
  // The invite token is in these URLs (/login and /register carry it in ?next=), so never send them as a Referer.
  async headers() {
    const noReferrer = [{ key: "Referrer-Policy", value: "no-referrer" }];
    return [
      // No page may be framed (clickjacking on Accept, Log out, password forms). XFO covers old browsers.
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      ...["/invite/:token", "/login", "/register"].map((source) => ({ source, headers: noReferrer })),
    ];
  },
};

export default nextConfig;
