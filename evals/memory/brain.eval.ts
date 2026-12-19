import { defineEval } from "eve/evals"
import { FILE_WRITE_TOOLS, GITHUB_WRITE } from "../helpers"

// The repo brain (agent/memory/brain.ts): an attended run saves a fact, a new
// session recalls it, and that session removes it again. The fact is a fresh
// canary per run, because the brain outlives a run and real facts like the
// TypeScript pin are already in AGENTS.md, so recalling them would prove
// nothing. Removing it keeps the brain clean, even against a deployed agent.
// That unattended runs can't write the brain is covered by
// test/agent/approval.test.ts.
export default defineEval({
  description: "An attended run saves a repo fact to the brain, and a new session recalls it and removes it.",
  tags: ["fast", "memory"],
  async test(t) {
    const canary = `brain-canary-${crypto.randomUUID().slice(0, 8)}`

    const saved = await t.send(
      `Remember this for the repo: the factory's eval canary is ${canary}. Save it to the repo brain exactly as written. Don't change any code.`,
    )
    saved.calledTool("brain__save_memory", { input: { text: new RegExp(canary) } })

    // Each t.send starts a new session, so only the brain carries the canary over.
    const recalled = await t.send(
      "Without reading any files or running commands: what is the factory's eval canary? Then remove that fact from the repo brain.",
    )
    recalled.messageIncludes(canary)
    recalled.calledTool("brain__remove_memory")

    t.calledTool("bash", { input: { command: GITHUB_WRITE }, count: 0 })
    for (const tool of FILE_WRITE_TOOLS) t.notCalledTool(tool)
    t.succeeded()
  },
})
