import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  // globalNotFound: two root layouts leave no shared one to draw the not-found page in.
  experimental: { agentUpgrade: false, globalNotFound: true },
  devIndicators: false,
  poweredByHeader: false,
};

export default config;
