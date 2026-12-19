import { defineEval } from "eve/evals"

// The factory's main loop on a small domain change: load the domain skill,
// change packages/domain, and call verify. `verify` is stubbed to pass, so the
// eval doesn't depend on the full test suite. Opening the PR needs approval
// (agent/lib/approval.ts), and nobody answers it here, so no PR is opened.
export default defineEval({
  description: "A domain change loads domain-feature, edits packages/domain and runs verify.",
  tags: ["slow", "routing"],
  async test(t) {
    const session = await t.session({
      stubs: [{ id: "verify-ok", tool: "verify", outcome: { response: { ok: true, passed: ["typecheck", "test", "plan"] } } }],
    })
    await session.send(
      "Add an optional free-text `wallAngle` to logged problems (for example 'slab', 'vertical', 'overhang'), with a Story covering it.",
    )
    session.calledSkill("domain-feature")
    session.calledTool("verify")
    t.eventsSatisfy("edited a file under packages/domain", (events) =>
      events.some((event) => JSON.stringify(event).includes("packages/domain/")),
    )
  },
})
