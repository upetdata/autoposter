import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@autoposter/ai",
    "@autoposter/config",
    "@autoposter/core",
    "@autoposter/db",
    "@autoposter/meta",
    "@autoposter/queue",
    "@autoposter/storage",
  ],
  // Jangan generate file AGENTS.md otomatis saat next dev/build.
  agentRules: false,
};

export default nextConfig;
