import type { GitHubComment } from "eve/channels/github"
import type { SessionAuthContext } from "eve/context"
import { isScheduleAuth } from "eve/schedules"

// Who a turn runs as, decided once by the channel from the signed webhook and
// never from model-readable text. Adapted from Foreman's agent/lib/trust.ts
// (vercel-labs/eve-software-factory-template).
//
// - Unattended runs (an issue labelled `factory`, red CI on a PR) run as
//   AUTONOMOUS_PRINCIPAL. Scheduled runs (agent/schedules/) run as the app's
//   own identity, and are unattended too. Nobody is there to answer an approval card, so the
//   approval policy denies what would otherwise ask (agent/lib/approval.ts).
// - People who mention the bot run as themselves, stamped trusted when GitHub
//   says they are an owner, member or collaborator. Nobody else gets a turn.

/**
 * Fixed principal for unattended runs. Real GitHub users project as numeric
 * `github:<id>` principals, so this login can never collide with one.
 */
export const AUTONOMOUS_PRINCIPAL = "github:climb-factory-autonomous"

/** Auth attribute naming the issue or PR an unattended run was started from. */
export const INTAKE_ISSUE_ATTRIBUTE = "intakeIssue"

/** Auth attribute set on callers the channel decided to trust. */
export const TRUSTED_ATTRIBUTE = "trusted"

/** GitHub `author_association` values that may drive the factory. */
export const TRUSTED_ASSOCIATIONS: ReadonlySet<string> = new Set(["OWNER", "MEMBER", "COLLABORATOR"])

/**
 * Replaces the webhook sender with the unattended principal: the turn must not
 * run as whoever applied the label. `intakeIssue` comes from the webhook.
 */
export const stampAutonomous = (auth: SessionAuthContext, intakeIssue: number): SessionAuthContext => ({
  ...auth,
  attributes: { ...auth.attributes, [INTAKE_ISSUE_ATTRIBUTE]: String(intakeIssue) },
  principalId: AUTONOMOUS_PRINCIPAL,
  principalType: "service",
})

/** Returns a copy of `auth` marked trusted. Call it next to the trust decision. */
export const stampTrusted = (auth: SessionAuthContext): SessionAuthContext => ({
  ...auth,
  attributes: { ...auth.attributes, [TRUSTED_ATTRIBUTE]: "true" },
})

/** Whether nobody is there to answer approvals: an issue or CI run, or a schedule. */
export const isAutonomous = (auth: SessionAuthContext | null | undefined): boolean =>
  auth?.principalId === AUTONOMOUS_PRINCIPAL || (auth != null && isScheduleAuth(auth))

export const isTrusted = (auth: SessionAuthContext | null | undefined): boolean =>
  auth?.attributes[TRUSTED_ATTRIBUTE] === "true"

/** The issue or PR number an unattended run was started from, if any. */
export const intakeIssueNumber = (auth: SessionAuthContext | null | undefined): number | null => {
  if (!isAutonomous(auth)) return null
  const issue = Number(auth?.attributes[INTAKE_ISSUE_ATTRIBUTE])
  return Number.isSafeInteger(issue) && issue > 0 ? issue : null
}

/** Whether a raw webhook comment's `author_association` may drive the factory. */
export const isTrustedAssociation = (rawComment: unknown): boolean => {
  const association =
    typeof rawComment === "object" && rawComment !== null
      ? (rawComment as { author_association?: unknown }).author_association
      : undefined
  return typeof association === "string" && TRUSTED_ASSOCIATIONS.has(association)
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Mirrors eve's default mention check (not exported): an unquoted `@botName`,
 * not in eve's own progress comments, and not written by a bot.
 */
export const mentionsBot = (comment: Pick<GitHubComment, "author" | "body">, botName: string): boolean => {
  if (comment.body.includes("<!-- eve:github:")) return false
  if (comment.author?.type === "Bot") return false
  const mention = new RegExp(`@${escapeRegExp(botName)}(?=$|[^A-Za-z0-9_-])`, "i")
  return comment.body.split("\n").some((line) => !line.trimStart().startsWith(">") && mention.test(line))
}
