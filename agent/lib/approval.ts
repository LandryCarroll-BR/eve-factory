import type { ApprovalPolicy } from "eve/tools/approval"
import { once } from "eve/tools/approval"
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

/** Files whose changes a person approves: infra, CI, secrets. */
const SENSITIVE_PATH = /(^|\/)(alchemy\.run\.ts|\.github\/|\.env[^/]*$|agent\/)/

/** Commands the factory never runs, with the reason the model gets. */
const FORBIDDEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(alchemy|bun run|npm run)\s+(deploy|destroy)\b/, "The factory never deploys or destroys; ask a person."],
  [/\b(eve|vercel)\s+deploy\b/, "The factory never deploys; ask a person."],
  [/\bgh\s+pr\s+merge\b/, "Only maintainers merge pull requests."],
  [/\bgit\s+push\b[^\n;&|]*\s(--force\b|-f\b|--force-with-lease\b|\+)/, "Never force-push."],
  [/\bgit\s+push\b[^\n;&|]*\b(main|master)\b/, "Never push to main; push a factory/ branch and open a draft PR."],
  [/\bgit\s+push\b[^\n;&|]*\s--delete\b/, "Never delete remote branches."],
]

/** Commands a person approves first. */
const ASK: ReadonlyArray<RegExp> = [/\bgh\s+pr\s+ready\b/, /\bgh\s+(issue|pr)\s+close\b/]

const PR_CREATE = /\bgh\s+pr\s+create\b/
const DRAFT_FLAG = /\s--draft\b/

const UNATTENDED =
  "This run is unattended, so nobody can approve this. Don't retry it: say in your reply (and the PR body, if there is one) what a person needs to do."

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

  if (toolName === "write_file" || toolName === "edit_file") {
    const path = inputString(toolInput, "path", "filePath") ?? ""
    return SENSITIVE_PATH.test(path) ? ask() : undefined
  }

  return undefined
}
