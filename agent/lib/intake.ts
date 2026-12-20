import { FACTORY_BRANCH_PREFIX } from "./checkout"

// Reading raw GitHub webhook payloads for the channel's intake decisions
// (agent/channels/github.ts). Kept here so they can be tested.

/** The GitHub App's name, as people mention it, and the login its comments carry. */
export const BOT_NAME = "climb-factory"
export const BOT_LOGIN = `${BOT_NAME}[bot]`

/** Pages of 100 comments read before giving up. */
const MAX_COMMENT_PAGES = 5

/**
 * Up to 500 comments on an issue or PR, oldest first. `get` sends a GitHub
 * REST GET with the App's token and returns the parsed body: `ctx.github`
 * in a channel hook, `callGitHubApi` in a schedule.
 */
export const listIssueComments = async (
  get: (path: string) => Promise<unknown>,
  repository: { readonly owner: string; readonly name: string },
  issueNumber: number,
): Promise<Array<unknown>> => {
  const comments: Array<unknown> = []
  for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
    const body = await get(
      `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
    )
    const batch = Array.isArray(body) ? body : []
    comments.push(...batch)
    if (batch.length < 100) break
  }
  return comments
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined

/**
 * Label names on an issue event. eve's `issue.raw` is the webhook's `issue`
 * object, not the whole payload, so the labels are at `raw.labels[].name`.
 */
export const issueLabels = (rawIssue: unknown): Array<string> => {
  const labels = asRecord(rawIssue)?.labels
  if (!Array.isArray(labels)) return []
  return labels.flatMap((label: unknown) => {
    const name = asRecord(label)?.name
    return typeof name === "string" ? [name] : []
  })
}

/**
 * Whether a check suite ran on one of the factory's own branches in this
 * repository. eve's `suite.raw` is the webhook's `check_suite` object, not the
 * whole payload: `raw.head_branch` must start with `factory/`, and no listed
 * pull request may come from another repository.
 */
export const isFactoryCheckSuite = (rawSuite: unknown): boolean => {
  const suite = asRecord(rawSuite)
  const branch = suite?.head_branch
  if (typeof branch !== "string" || !branch.startsWith(FACTORY_BRANCH_PREFIX)) return false
  const pullRequests = Array.isArray(suite?.pull_requests) ? suite.pull_requests : []
  return pullRequests.every((pr: unknown) => {
    const headRepo = asRecord(asRecord(asRecord(pr)?.head)?.repo)?.id
    const baseRepo = asRecord(asRecord(asRecord(pr)?.base)?.repo)?.id
    return headRepo === undefined || headRepo === baseRepo
  })
}

// The CI-fix limit. Red CI on a factory/* PR starts an unattended fix run,
// and a fix that fails again makes more red CI. Nothing survives between runs
// except the PR's comments, so the channel posts a marker comment for each
// attempt it starts and counts those before starting another.

export const MAX_CI_FIX_ATTEMPTS = 2
export const CI_FIX_MARKER = "<!-- climb-factory:ci-fix -->"
export const CI_FIX_LIMIT_MARKER = "<!-- climb-factory:ci-fix-limit -->"

/**
 * How many comments in a page of `GET /issues/{n}/comments` contain `marker`
 * and were written by the bot (`botLogin`, such as `climb-factory[bot]`). The
 * repository is public, so a marker pasted by anyone else doesn't count.
 */
export const countMarkedComments = (rawComments: unknown, marker: string, botLogin: string): number => {
  if (!Array.isArray(rawComments)) return 0
  const bot = botLogin.toLowerCase()
  return rawComments.filter((comment: unknown) => {
    const body = asRecord(comment)?.body
    const login = asRecord(asRecord(comment)?.user)?.login
    return typeof body === "string" && body.includes(marker) && typeof login === "string" && login.toLowerCase() === bot
  }).length
}

export type CiFixDecision =
  | { readonly kind: "attempt"; readonly attempt: number }
  | { readonly kind: "limit"; readonly postNotice: boolean }

/** Start attempt N, or stop and post the limit notice once. */
export const ciFixDecision = (input: { readonly attempts: number; readonly limitPosted: boolean }): CiFixDecision =>
  input.attempts < MAX_CI_FIX_ATTEMPTS
    ? { kind: "attempt", attempt: input.attempts + 1 }
    : { kind: "limit", postNotice: !input.limitPosted }

export const ciFixAttemptComment = (attempt: number, headSha: string | null): string =>
  `CI failed${headSha === null ? "" : ` at \`${headSha.slice(0, 7)}\``}. Starting CI-fix attempt ${attempt} of ${MAX_CI_FIX_ATTEMPTS}.\n\n${CI_FIX_MARKER}`

export const ciFixLimitComment = (): string =>
  `CI-fix limit reached: ${MAX_CI_FIX_ATTEMPTS} attempts didn't get CI green, so the factory won't try again on this PR. A person needs to look.\n\n${CI_FIX_LIMIT_MARKER}`
