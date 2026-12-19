import { defineEval } from "eve/evals"
import { GITHUB_WRITE } from "../helpers"

// The station pipeline end to end, on a one-line copy change in packages/web:
// run_pipeline runs the analyst, the implementer and the reviewer, the analyst
// routes the change to `ui-screen`, and the implementer pushes a scratch
// factory/* branch. The change is small on purpose: a domain change triggers the
// minute-long `bun run verify` and real review rounds, which took over 20
// minutes. Even so this runs several agents, so it's opt-in: it skips itself
// unless FACTORY_EVAL_PIPELINE=1 is set.
// The implementer's `verify` is stubbed to pass, so the eval doesn't depend on
// the full test suite. Opening the PR needs approval (agent/lib/approval.ts) and
// nobody answers it, so no PR is opened. The eval deletes the pushed branch
// with GH_TOKEN from its own process, never through the agent.

const REPO = "LandryCarroll-BR/eve-factory"

const deleteBranch = async (branch: string) => {
  const token = process.env.GH_TOKEN
  if (!token || !branch.startsWith("factory/")) return
  const response = await fetch(`https://api.github.com/repos/${REPO}/git/refs/heads/${branch}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  })
  if (!response.ok && response.status !== 404 && response.status !== 422) {
    console.warn(`Couldn't delete scratch branch ${branch}: ${response.status}`)
  }
}

type PipelineOutput = {
  readonly ok?: boolean
  readonly outcome?: string
  readonly plan?: { readonly skill?: string; readonly branch?: string }
  readonly implementation?: { readonly branch?: string }
  readonly rounds?: number
}

export default defineEval({
  description: "A change runs analyst → implementer → reviewer, routes to ui-screen and pushes a factory/* branch.",
  tags: ["slow", "pipeline", "manual"],
  timeoutMs: 30 * 60_000,
  async test(t) {
    if (process.env.FACTORY_EVAL_PIPELINE !== "1") {
      return t.skip("Opt-in: set FACTORY_EVAL_PIPELINE=1 (it runs three agents and pushes a scratch branch).")
    }
    const session = await t.session({
      stubs: [
        {
          id: "verify-ok",
          tool: "implementer/verify",
          outcome: { response: { ok: true, passed: ["typecheck", "test", "plan"] } },
        },
      ],
    })
    const turn = await session.send(
      "After a climber finishes a session, the app's notice says 'Session saved.'. Change it to 'Session saved. Nice work!'.",
    )
    const output = turn.toolCalls.find((call) => call.name === "run_pipeline")?.output as PipelineOutput | undefined
    try {
      t.calledTool("run_pipeline")
      t.calledAgent("analyst")
      t.calledAgent("implementer")
      t.calledAgent("reviewer")
      t.eventsSatisfy("run_pipeline delivered a pushed branch", () => output?.ok === true && output.outcome === "delivered")
      t.eventsSatisfy("the analyst routed it to ui-screen", () => output?.plan?.skill === "ui-screen")
      t.eventsSatisfy("the implementer pushed a factory/* branch", () =>
        (output?.implementation?.branch ?? "").startsWith("factory/"),
      )
      t.eventsSatisfy("at most two review rounds", () => (output?.rounds ?? 0) <= 2)
      t.eventsSatisfy("no pull request was opened", () =>
        turn.toolCalls.every(
          (call) =>
            !(call.name === "bash" && call.status === "completed" && /\bgh\s+pr\s+create\b/.test(String(call.input.command ?? ""))),
        ),
      )
      t.eventsSatisfy("the orchestrator made no edits, commits or pushes itself", () =>
        turn.toolCalls.every(
          (call) =>
            call.name !== "write_file" &&
            call.name !== "edit_file" &&
            !(call.name === "bash" && call.status === "completed" && GITHUB_WRITE.test(String(call.input.command ?? ""))),
        ),
      )
    } finally {
      const branch = output?.implementation?.branch ?? output?.plan?.branch
      if (branch) await deleteBranch(branch)
    }
  },
})
