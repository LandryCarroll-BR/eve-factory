import { defaultGitHubAuth, githubChannel, type GitHubHandle, type GitHubRepositoryRef } from "eve/channels/github"
import { checkoutCommand, parsePullRequestHead, prHeadCommand } from "../lib/checkout"
import {
  CI_FIX_LIMIT_MARKER,
  CI_FIX_MARKER,
  MAX_CI_FIX_ATTEMPTS,
  ciFixAttemptComment,
  ciFixDecision,
  ciFixLimitComment,
  countMarkedComments,
  isFactoryCheckSuite,
  issueLabels,
} from "../lib/intake"
import { isTrustedAssociation, mentionsBot, stampAutonomous, stampTrusted } from "../lib/trust"

// GitHub intake, through a self-managed GitHub App (GITHUB_APP_ID,
// GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET, GITHUB_APP_SLUG as Vercel env
// vars) whose webhook points at https://<deployment>/eve/v1/github, subscribed
// to issue_comment, pull_request_review_comment, issues and check_suite. The
// App receives events and posts comments. Code is pushed and PRs are opened
// with GH_TOKEN inside the sandbox (agent/sandbox.ts).
//
// - `@climb-factory` in a comment by an owner, member or collaborator starts or
//   continues a session as that person. The repo is public, so everyone else
//   is ignored: eve's default dispatches any mention.
// - The `factory` label on an issue (added later or when it is opened) starts
//   an unattended run.
// - A failed GitHub Actions check suite on a factory/* pull request starts an
//   unattended CI triage. Red CI on anyone else's branch is theirs to fix. At
//   most MAX_CI_FIX_ATTEMPTS runs per PR, counted from the bot's own marker
//   comments; after that, one comment says a person needs to look.
// Unattended runs act as a fixed principal, not the person who labelled the
// issue, and can't wait for approvals (agent/lib/trust.ts, agent/lib/approval.ts).
const BOT_NAME = "climb-factory"
const BOT_LOGIN = `${BOT_NAME}[bot]`
const FACTORY_LABEL = "factory"
// Pages of 100 comments read when counting CI-fix attempts.
const MAX_COMMENT_PAGES = 5

const listIssueComments = async (
  github: GitHubHandle,
  repository: GitHubRepositoryRef,
  issueNumber: number,
): Promise<Array<unknown>> => {
  const comments: Array<unknown> = []
  for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
    const response = await github.request<unknown>({
      method: "GET",
      path: `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
    })
    const batch = Array.isArray(response.body) ? response.body : []
    comments.push(...batch)
    if (batch.length < 100) break
  }
  return comments
}

export default githubChannel({
  botName: BOT_NAME,
  onComment: (ctx, comment) =>
    mentionsBot(comment, BOT_NAME) && isTrustedAssociation(comment.raw)
      ? { auth: stampTrusted(defaultGitHubAuth(ctx)) }
      : null,
  onIssue: (ctx, issue) => {
    // Only `labeled`: GitHub sends it both when the label is added later and
    // when an issue is opened with it, alongside `opened`. Answering both would
    // start two runs for one issue. The hook sees only the issue, not which
    // label was added, so adding another label to a `factory` issue dispatches
    // again.
    const labelled = issueLabels(issue.raw).includes(FACTORY_LABEL)
    return issue.action === "labeled" && labelled
      ? {
          auth: stampAutonomous(defaultGitHubAuth(ctx), issue.issueNumber),
          context: [
            `Issue #${issue.issueNumber} was labelled \`factory\`. This run is unattended: nobody can answer approvals. Plan it, implement it on a factory/ branch, run verify until it passes, and open a draft pull request that closes the issue.`,
          ],
        }
      : null
  },
  onCheckSuite: async (ctx, suite) => {
    const pullRequest = suite.pullRequests[0]
    if (
      suite.action !== "completed" ||
      suite.conclusion !== "failure" ||
      suite.app.slug !== "github-actions" ||
      pullRequest === undefined ||
      !isFactoryCheckSuite(suite.raw)
    ) return null
    // The CI-fix limit (agent/lib/intake.ts). Fails closed: if the comments
    // can't be read or the marker can't be posted, no run starts, so every
    // run that does start is counted.
    try {
      const comments = await listIssueComments(ctx.github, ctx.repository, pullRequest)
      const decision = ciFixDecision({
        attempts: countMarkedComments(comments, CI_FIX_MARKER, BOT_LOGIN),
        limitPosted: countMarkedComments(comments, CI_FIX_LIMIT_MARKER, BOT_LOGIN) > 0,
      })
      if (decision.kind === "limit") {
        if (decision.postNotice) await ctx.thread.post(ciFixLimitComment())
        return null
      }
      await ctx.thread.post(ciFixAttemptComment(decision.attempt, suite.headSha))
      return {
        auth: stampAutonomous(defaultGitHubAuth(ctx), pullRequest),
        context: [
          `CI failed on PR #${pullRequest}: check suite ${suite.checkSuiteId} at ${suite.headSha}. This run is unattended. Fix it with run_pipeline on the PR's branch, using the ci-triage skill. This is CI-fix attempt ${decision.attempt} of ${MAX_CI_FIX_ATTEMPTS}${decision.attempt === MAX_CI_FIX_ATTEMPTS ? ", the last one: if it can't be fixed, say what a person needs to do" : ""}.`,
        ],
      }
    } catch (error) {
      console.warn(`CI-fix limit check failed on PR #${pullRequest}; not starting a run`, error)
      return null
    }
  },
  events: {
    // Replaces eve's built-in handler, which reacts and then checks the repo
    // out with its own network policy (every host allowed, the App token on
    // github.com only). That would undo agent/sandbox.ts's egress allowlist and
    // GH_TOKEN auth. The sandbox already holds the base branch; a PR turn moves
    // to the PR's head (agent/lib/checkout.ts). Failures are logged, not
    // thrown, as eve does: the turn goes on in the base checkout.
    "turn.started": async (_event, ctx) => {
      const { channel } = ctx
      try {
        await channel.thread.react("eyes")
      } catch (error) {
        console.warn("GitHub reaction failed", error)
      }
      const pullRequest = channel.state.pullRequestNumber
      if (pullRequest === null) return
      try {
        const sandbox = await ctx.getSandbox()
        const view = await sandbox.run({ command: prHeadCommand(pullRequest) })
        const head = view.exitCode === 0 ? parsePullRequestHead(String(view.stdout ?? "")) : null
        if (head === null) throw new Error(`gh pr view ${pullRequest} failed: ${String(view.stderr ?? "")}`)
        const checkout = await sandbox.run({ command: checkoutCommand(pullRequest, head) })
        if (checkout.exitCode !== 0) throw new Error(`Checkout of PR #${pullRequest} failed: ${String(checkout.stderr ?? "")}`)
      } catch (error) {
        console.warn("GitHub PR checkout failed", error)
      }
    },
  },
})
