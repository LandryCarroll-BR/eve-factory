import { defineAgent } from "eve"
import { openai } from "eve/models/openai"
import { factoryApproval } from "./lib/approval"
import { factorySessionUsage } from "./lib/limits"

// Calls OpenAI directly (no Vercel AI Gateway). Reads OPENAI_API_KEY:
// from .env.local locally, from the Vercel project's env vars when deployed.
// The orchestrator writes no code, so it runs on the cheapest model; only the
// implementer station runs on gpt-6.2-sol.
export default defineAgent({
  model: openai("gpt-6-luna"),
  // One policy over every tool call: no deploys, no pushes to main, approval
  // for infra/CI/agent edits and for opening a PR (agent/lib/approval.ts).
  approval: factoryApproval,
  // A token cap per session, which the stations inherit (agent/lib/limits.ts).
  limits: { sessionUsage: factorySessionUsage },
})
