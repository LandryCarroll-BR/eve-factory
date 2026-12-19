import { defineAgent } from "eve"
import { openai } from "eve/models/openai"
import { factoryApproval } from "./lib/approval"

// Calls OpenAI directly (no Vercel AI Gateway). Reads OPENAI_API_KEY:
// from .env.local locally, from the Vercel project's env vars when deployed.
export default defineAgent({
  model: openai("gpt-6.3-astra"),
  // One policy over every tool call: no deploys, no pushes to main, approval
  // for infra/CI/agent edits and for opening a PR (agent/lib/approval.ts).
  approval: factoryApproval,
})
