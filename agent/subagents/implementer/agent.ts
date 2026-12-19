import { defineAgent } from "eve"
import { openai } from "eve/models/openai"
import { implementerApproval } from "../../lib/approval"

// Station 2 of run_pipeline (agent/tools/run_pipeline.ts). Changes the code,
// runs verify and pushes a factory/* branch, then returns an Implementation
// (agent/lib/stations.ts). The orchestrator opens the pull request.
export default defineAgent({
  description: "Implement a plan on a factory/* branch, run verify until it passes, and push.",
  model: openai("gpt-6.3-astra"),
  approval: implementerApproval,
  tool: false,
})
