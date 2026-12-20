import { defineAgent } from "eve"
import { openai } from "eve/models/openai"
import { readOnlyApproval } from "../../lib/approval"

// Station 3 of run_pipeline (agent/tools/run_pipeline.ts). Judges the pushed
// branch against the plan's acceptance criteria and returns a ReviewVerdict
// (agent/lib/stations.ts). It runs on a different model from the implementer
// (gpt-6-luna, not gpt-6.2-sol) so it doesn't share its blind spots.
export default defineAgent({
  description: "Review a pushed factory/* branch against a plan's acceptance criteria. Read-only.",
  model: openai("gpt-6-luna"),
  approval: readOnlyApproval,
  tool: false,
})
