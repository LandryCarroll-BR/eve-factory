import type { ApprovalPolicy } from "eve/tools/approval"
import { once } from "eve/tools/approval"
import { SENSITIVE_PATH } from "./paths"
import { isAutonomous } from "./trust"

// Every approval rule the factory has lives here, applied to every tool call
// from agent.ts. eve keeps the stricter of this and a tool's own policy.
// Branch protection on `main` and a repo-scoped token are the real guarantees;
// these rules stop the obvious mistakes before they reach GitHub.
//
// Unattended runs (agent/lib/trust.ts) have nobody to answer an approval card,
// so a rule that would ask denies instead, with a reason the model can relay,
// and a draft `gh pr create` is allowed outright. Otherwise the run would park
// forever on its first approval.


/** Commands the factory never runs, with the reason the model gets. */
const FORBIDDEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(alchemy|bun run|npm run)\s+(deploy|destroy)\b/, "The factory never deploys or destroys; ask a person."],
  [/\b(eve|vercel)\s+deploy\b/, "The factory never deploys; ask a person."],
  [/\bgh\s+pr\s+merge\b/, "Only maintainers merge pull requests."],
  [/\bgit\s+push\b[^\n;&|]*\s(--force\b|-f\b|--force-with-lease\b|\+)/, "Never force-push."],
  [/\bgit\s+push\b[^\n;&|]*\b(main|master)\b/, "Never push to main; push a factory/ branch and open a draft PR."],
  [/\bgit\s+push\b[^\n;&|]*\s--delete\b/, "Never delete remote branches."],
  [
    /\bbun\s+run\s+verify\b/,
    "Call the `verify` tool instead: it runs the domain rules check once, and only when packages/domain changed.",
  ],
]

/** Commands a person approves first. */
const ASK: ReadonlyArray<RegExp> = [/\bgh\s+pr\s+ready\b/, /\bgh\s+(issue|pr)\s+close\b/]

const PR_CREATE = /\bgh\s+pr\s+create\b/
const DRAFT_FLAG = /\s--draft\b/

const UNATTENDED =
  "This run is unattended, so nobody can approve this. Don't retry it: say in your reply (and the PR body, if there is one) what a person needs to do."

/** The repo brain's tools (agent/memory/brain.ts). */
const BRAIN_WRITE: ReadonlySet<string> = new Set(["brain__save_memory", "brain__remove_memory"])

const BRAIN_UNATTENDED =
  "Unattended runs can't change the repo brain: issue text could plant a fact. List it under 'Needs a person' in the PR body or comment instead."

/** The deploy station's tool (agent/tools/deploy.ts). */
const DEPLOY_TOOL = "deploy"

const DEPLOY_UNATTENDED =
  "Only a person can start a deploy. Don't retry it: say in your reply that a person can ask the factory to deploy."

const prOnce = once()

const inputString = (input: unknown, ...keys: ReadonlyArray<string>): string | undefined => {
  if (typeof input !== "object" || input === null) return undefined
  for (const key of keys) {
    const value = (input as Record<string, unknown>)[key]
    if (typeof value === "string") return value
  }
  return undefined
}

export const factoryApproval: ApprovalPolicy = (ctx) => {
  const { toolName, toolInput } = ctx
  const unattended = isAutonomous(ctx.session.auth.current)
  const ask = () => (unattended ? ({ type: "denied", reason: UNATTENDED } as const) : "user-approval")

  if (toolName === "bash") {
    const command = inputString(toolInput, "command") ?? ""
    for (const [pattern, reason] of FORBIDDEN) {
      if (pattern.test(command)) return { type: "denied", reason }
    }
    if (ASK.some((pattern) => pattern.test(command))) return ask()
    // Opening a pull request (the git extension's `pr` skill runs this in bash).
    // Attended: ask once per session. Unattended: drafts only, no approval.
    if (PR_CREATE.test(command)) {
      if (!unattended) return prOnce(ctx)
      return DRAFT_FLAG.test(command)
        ? { type: "approved", reason: "Unattended runs may open draft pull requests." }
        : { type: "denied", reason: "Unattended runs open draft pull requests only: add --draft." }
    }
    return undefined
  }

  // A saved fact is recalled in every later session, so only a run a person
  // started may change the brain. Attended runs need no card.
  if (BRAIN_WRITE.has(toolName)) {
    return unattended ? { type: "denied", reason: BRAIN_UNATTENDED } : undefined
  }

  if (toolName === "write_file" || toolName === "edit_file") {
    const path = inputString(toolInput, "path", "filePath") ?? ""
    return SENSITIVE_PATH.test(path) ? ask() : undefined
  }

  // The deploy station (agent/tools/deploy.ts) asks a person itself, with the
  // commit and what changed, so an attended call needs no card here. Nobody
  // can answer that question on an unattended run: refuse it up front.
  if (toolName === DEPLOY_TOOL) {
    return unattended ? { type: "denied", reason: DEPLOY_UNATTENDED } : undefined
  }

  return undefined
}

// Station policies (agent/subagents/*). A declared subagent inherits nothing
// from the root, so each station's agent.ts sets one of these. Auth travels
// with each message, so `isAutonomous` sees the same caller as the root.

/** Commands that change the repository or GitHub; read-only stations never run them. */
const WRITES =
  /\bgit\s+(commit|push|merge|rebase|reset|checkout\s+-[bB]|switch\s+-c|branch\s+-[dDmM]|tag|stash)\b|\bgh\s+(pr|issue|release|repo|api)\s+(create|edit|close|merge|ready|comment|review|delete|-X)\b|\bgh\s+api\b[^\n]*\s(-X|--method)\s*(POST|PUT|PATCH|DELETE)\b/

const READ_ONLY = "This station is read-only: it reads the checkout and reports back. The implementer makes changes."

/**
 * Analyst and reviewer: no file edits, no commits, pushes or GitHub writes.
 * Their `write_file` and `edit_file` tools are also removed; this catches bash.
 * `git worktree add` and `git fetch` stay allowed: the reviewer needs them.
 */
export const readOnlyApproval: ApprovalPolicy = (ctx) => {
  const { toolName, toolInput } = ctx
  if (toolName === "write_file" || toolName === "edit_file") return { type: "denied", reason: READ_ONLY }
  if (toolName === "bash") {
    const command = inputString(toolInput, "command") ?? ""
    if (WRITES.test(command)) return { type: "denied", reason: READ_ONLY }
  }
  return factoryApproval(ctx)
}

/** Implementer: the factory's rules, but pull requests are the orchestrator's to open. */
export const implementerApproval: ApprovalPolicy = (ctx) => {
  if (ctx.toolName === "bash" && PR_CREATE.test(inputString(ctx.toolInput, "command") ?? "")) {
    return { type: "denied", reason: "Push the branch and stop: the orchestrator opens the pull request." }
  }
  return factoryApproval(ctx)
}
