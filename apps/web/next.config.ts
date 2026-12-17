import type { NextConfig } from "next";
import { MAX_FILE_BYTES } from "./src/components/import-wizard/logic";

const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  // proxy.ts makes Next buffer every request body, cut at 10 MB by default; a cut upload reaches the API
  // short of its Content-Length and the rewrite fails with ECONNRESET. Room for the largest CSV plus multipart overhead.
  experimental: { proxyClientMaxBodySize: MAX_FILE_BYTES + 1024 * 1024 },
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
