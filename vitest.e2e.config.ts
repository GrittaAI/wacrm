import { defineConfig } from "vitest/config";

// End-to-end tests: the production build (`next start`) on a fresh
// Postgres, with AWS replaced by local fakes. See e2e/global-setup.ts.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["e2e/**/*.e2e.test.ts"],
    globalSetup: ["e2e/global-setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    // Same dummy key the app is started with (e2e/global-setup.ts).
    env: { ENCRYPTION_KEY: "0".repeat(64) },
  },
});
