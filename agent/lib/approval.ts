import type { ApprovalPolicy } from "eve/tools/approval"
import { once } from "eve/tools/approval"

// Every approval rule the factory has lives here, applied to every tool call
// from agent.ts. eve keeps the stricter of this and a tool's own policy.
// Branch protection on `main` and a repo-scoped token are the real guarantees;
// these rules stop the obvious mistakes before they reach GitHub.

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

  if (toolName === "bash") {
    const command = inputString(toolInput, "command") ?? ""
    for (const [pattern, reason] of FORBIDDEN) {
      if (pattern.test(command)) return { type: "denied", reason }
    }
    if (ASK.some((pattern) => pattern.test(command))) return "user-approval"
    // Opening a pull request (the git extension's `pr` skill runs this in bash):
    // ask once per session.
    if (/\bgh\s+pr\s+create\b/.test(command)) return prOnce(ctx)
    return undefined
  }

  if (toolName === "write_file" || toolName === "edit_file") {
    const path = inputString(toolInput, "path", "filePath") ?? ""
    return SENSITIVE_PATH.test(path) ? "user-approval" : undefined
  }

  return undefined
}
