import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/server/security/headers";

const isProduction = process.env.NODE_ENV === "production";
const securityHeaders = buildSecurityHeaders(isProduction);

function resolveServerActionAllowedOrigins(): string[] {
  const raw = process.env.APP_URL ?? "http://localhost:3000";
  try {
    return [new URL(raw).host];
  } catch {
    return ["localhost:3000"];
  }
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: [
    "@autoposter/ai",
    "@autoposter/config",
    "@autoposter/core",
    "@autoposter/db",
    "@autoposter/meta",
    "@autoposter/queue",
    "@autoposter/storage",
  ],
  experimental: {
    serverActions: {
      allowedOrigins: resolveServerActionAllowedOrigins(),
    },
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  // Jangan generate file AGENTS.md otomatis saat next dev/build.
  agentRules: false,
};

export default nextConfig;
