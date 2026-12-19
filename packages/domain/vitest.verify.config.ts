import { defineConfig } from "vitest/config"

// The model's rules, checked by Verify: `bun run verify`. Runs under Node, not Bun.
export default defineConfig({ test: { include: ["test/**/*.verify.test.ts"], testTimeout: 300_000 } })
