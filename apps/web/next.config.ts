import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  // Retain only the active dev page in the isolated Skills E2E runner.
  ...(process.env.REVIEW_ROUTER_SKILLS_E2E === "1"
    ? { onDemandEntries: { pagesBufferLength: 1 } }
    : {}),
  // Server Function arguments include transient API keys and OAuth codes.
  // Keep request/error diagnostics without printing those arguments in dev.
  logging: { serverFunctions: false },
  serverExternalPackages: [
    "@777genius/subscription-runtime",
    "@reviewrouter/features-auth/native/central-session-runtime",
  ],
  transpilePackages: [
    "@reviewrouter/identity-integration",
    "@reviewrouter/ui",
    "@reviewrouter/features-review-statistics",
    "@reviewrouter/features-review-history",
    "@reviewrouter/features-hosted-account-pool",
  ],
  turbopack: {
    resolveExtensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
  },
  webpack: (config, { isServer, nextRuntime }) => {
    // A workspace symlink can resolve outside node_modules. Externalize only
    // this pure emitted leaf by its exact public request in both server layers.
    if (isServer && nextRuntime === "nodejs") {
      if (!Array.isArray(config.externals))
        throw new Error("central_session_native_externals_unavailable");
      config.externals.unshift({
        "@reviewrouter/features-auth/native/central-session-runtime":
          "module @reviewrouter/features-auth/native/central-session-runtime",
      });
    }
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
