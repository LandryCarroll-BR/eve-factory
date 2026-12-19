import { defineConfig } from "vitest/config"

// One run over every package, plus the root (the stack).
export default defineConfig({
  test: {
    projects: [
      "packages/*",
      { test: { name: "stack", include: ["test/**/*.test.ts"] } },
    ],
  },
})
