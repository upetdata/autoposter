import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@autoposter/config", "@autoposter/core", "@autoposter/db", "@autoposter/queue"],
  // Jangan generate file AGENTS.md otomatis saat next dev/build.
  agentRules: false,
};

export default nextConfig;
