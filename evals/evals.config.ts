import { defineEvalConfig } from "eve/evals"

// No `judge`: its default model goes through the Vercel AI Gateway, which we
// don't use. Grade with scoped assertions instead.
export default defineEvalConfig({
  maxConcurrency: 1,
  timeoutMs: 15 * 60_000,
})
