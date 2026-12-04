import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@reviewrouter/identity-integration"],
  webpack(config) {
    // Match the owning web app's public workspace ESM source resolution.
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};

export default nextConfig;
