import { defineConfig } from "vitest/config";

// Real-browser click-through (Playwright + Chromium) against the
// production build, on the same stack as the e2e tests. See
// e2e/browser/click-through.browser.test.ts.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["e2e/browser/**/*.browser.test.ts"],
    globalSetup: ["e2e/global-setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    env: { ENCRYPTION_KEY: "0".repeat(64) },
  },
});
