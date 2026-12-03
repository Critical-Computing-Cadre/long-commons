import { defineConfig } from "vitest/config";

/** Tests named *.itest.ts need Postgres (TEST_DATABASE_URL), so they run apart from `pnpm test`. */
export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.itest.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
