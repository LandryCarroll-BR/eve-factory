import { defineAgent } from "eve"
import { openai } from "eve/models/openai"
import { readOnlyApproval } from "../../lib/approval"

// Station 1 of run_pipeline (agent/tools/run_pipeline.ts). Reads the checkout
// and returns a Plan (agent/lib/stations.ts). Only the pipeline calls it.
export default defineAgent({
  description: "Read the repository and turn a request into a plan with acceptance criteria. Read-only.",
  model: openai("gpt-6.3-astra"),
  approval: readOnlyApproval,
  tool: false,
})
