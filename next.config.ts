import type { NextConfig } from "next";
import os from "os";

const localLanIps = Object.values(os.networkInterfaces())
  .flat()
  .filter((net): net is os.NetworkInterfaceInfo => Boolean(net && net.family === "IPv4" && !net.internal))
  .map((net) => net.address);

const securityHeaders = [
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "SAMEORIGIN",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(self), geolocation=(self), microphone=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'self'; object-src 'self' blob: data:; base-uri 'self'",
  },
];

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    "*.local",
    ...localLanIps,
  ],
  output: "standalone",
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  compress: true,
  serverExternalPackages: ["@whiskeysockets/baileys", "pino"],
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "date-fns",
      "framer-motion",
      "@base-ui/react",
    ],
  },
  env: {
    NEXT_PUBLIC_BUILD_TIME:
      process.env.NODE_ENV === "production" ? new Date().toISOString() : "dev-local",
  },
  async headers() {
    return [
      {
        source: "/_next/static/:path*",
        headers: securityHeaders,
      },
      {
        source: "/:asset(favicon.ico|icon.png|logo.png|apple-icon.png)",
        headers: [
          ...securityHeaders,
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/((?!_next/static|_next/image|favicon.ico|icon.png|logo.png|apple-icon.png).*)",
        headers: [
          ...securityHeaders,
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, proxy-revalidate",
          },
          {
            key: "Pragma",
            value: "no-cache",
          },
          {
            key: "Expires",
            value: "0",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
