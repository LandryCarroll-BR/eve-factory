import { defineMemory } from "eve/memory"
import { fileMemory } from "eve/memory/file"

// The repo brain: one small document of facts about this repository, recalled
// into the orchestrator at the start of every turn. The orchestrator passes the
// relevant facts to the stations in run_pipeline's `context`, so stations need
// no slot. Tools: `brain__save_memory`, `brain__remove_memory`.
//
// One fixed scope for everyone, not `byPrincipal`: that would split the brain
// per person and turn it off for unattended runs, which must still read it.
// Only owners, members and collaborators reach the agent (lib/trust.ts).
// Unattended runs can't write it (lib/approval.ts), because issue text can
// carry prompt injection and a saved fact is recalled in every later session.
//
// Storage: Vercel Blob when deployed (`eve integration setup file-memory`),
// process-local memory under `eve dev`.
export default defineMemory({
  description:
    "The repo brain: stable facts about this repository learned from failures, such as pinned versions, setup steps, commands that must or mustn't run, and traps. Never secrets, issue or comment text, or details of the current task.",
  provider: fileMemory({ maxCharacters: 6_000 }),
  scope: "repo",
})
