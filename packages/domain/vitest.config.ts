import { configDefaults, defineConfig } from "vitest/config"

// Verify (test/*.verify.test.ts) proves and explores the model: about a minute.
// It runs with `bun run verify`, and in CI, not with every `bun run test`.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "test/**/*.verify.test.ts"],
    testTimeout: 30_000,
  },
})
