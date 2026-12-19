import { defineWorkflowTool } from "eve/tools"
import { z } from "zod"
import {
  analystMessage,
  fixMessage,
  Implementation,
  implementerMessage,
  MAX_REVIEW_ROUNDS,
  Plan,
  reviewerMessage,
  ReviewVerdict,
} from "../lib/stations"

// The station pipeline: analyst → implementer → reviewer, with at most
// MAX_REVIEW_ROUNDS send-backs. The order and the limit live here, in code,
// rather than in the orchestrator's prompt. Each station is a `tool: false`
// subagent under agent/subagents/, so only this tool reaches them. Stations
// never see the orchestrator's conversation: every message stands on its own.
// The orchestrator opens the draft PR from what this returns.

type Failure = { readonly ok: false; readonly stage: string; readonly error: string }

const failed = (stage: string, result: { status: string; error?: { message: string } | undefined }): Failure => ({
  ok: false,
  stage,
  error: result.error?.message ?? `The ${stage} turn ended ${result.status} without a structured result.`,
})

export default defineWorkflowTool({
  description:
    "Deliver a code change through the stations: an analyst plans it with acceptance criteria, an implementer changes the code, runs verify and pushes a factory/* branch, and a reviewer on another model checks the pushed branch (sent back at most twice). Returns the plan, the pushed branch and the review verdict, or the analyst's blocking questions. It doesn't open a pull request.",
  inputSchema: z.object({
    request: z.string().describe("What to build or fix, in full. The stations never see this conversation."),
    context: z
      .string()
      .optional()
      .describe("Issue or PR text, CI details, the PR's branch, and repo facts the stations need."),
  }),
  async *execute({ request, context }, ctx) {
    "use workflow"
    const base = await baseBranch()

    yield { stage: "analyst" }
    const planned = await (
      await ctx.agent("analyst").send(analystMessage(request, context, base), {
        outputSchema: Plan,
        signal: ctx.abortSignal,
      })
    ).result()
    if (planned.status !== "completed" || planned.data === undefined) return failed("analyst", planned)
    const plan = planned.data as Plan
    if (plan.questions.length > 0) return { ok: true as const, outcome: "questions" as const, plan }

    yield { stage: "implementer", round: 0 }
    const implementer = ctx.agent("implementer")
    let built = await (
      await implementer.send(implementerMessage(plan, request, base), {
        outputSchema: Implementation,
        signal: ctx.abortSignal,
      })
    ).result()
    if (built.status !== "completed" || built.data === undefined) return failed("implementer", built)
    let implementation = built.data as Implementation

    let round = 0
    for (;;) {
      yield { stage: "reviewer", round }
      // A fresh reviewer each round, so it judges the branch, not its last verdict.
      const reviewed = await (
        await ctx.agent("reviewer").send(reviewerMessage(plan, implementation, base), {
          outputSchema: ReviewVerdict,
          signal: ctx.abortSignal,
        })
      ).result()
      if (reviewed.status !== "completed" || reviewed.data === undefined) return failed("reviewer", reviewed)
      const verdict = reviewed.data as ReviewVerdict
      if (verdict.verdict === "approve" || round >= MAX_REVIEW_ROUNDS) {
        return { ok: true as const, outcome: "delivered" as const, plan, implementation, rounds: round, verdict }
      }

      round += 1
      yield { stage: "implementer", round }
      // The same implementer session, so it keeps what it learned.
      built = await (
        await implementer.send(fixMessage(verdict, round), { outputSchema: Implementation, signal: ctx.abortSignal })
      ).result()
      if (built.status !== "completed" || built.data === undefined) return failed("implementer", built)
      implementation = built.data as Implementation
    }
  },
})

/** The branch the sandbox checked out (agent/sandbox.ts). A step, because the body can't read env. */
async function baseBranch(): Promise<string> {
  "use step"
  return process.env.FACTORY_BASE_BRANCH ?? "main"
}
