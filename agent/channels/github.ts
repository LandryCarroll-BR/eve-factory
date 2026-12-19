import { defaultGitHubAuth, githubChannel } from "eve/channels/github"
import { isTrustedAssociation, mentionsBot, stampAutonomous, stampTrusted } from "../lib/trust"

// GitHub intake. Not live yet: it needs a GitHub App (GITHUB_APP_ID,
// GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET) whose webhook points at
// https://<deployment>/eve/v1/github, subscribed to issue_comment,
// pull_request_review_comment, issues and check_suite, and a deploy.
//
// - `@climb-factory` in a comment by an owner, member or collaborator starts or
//   continues a session as that person. The repo is public, so everyone else
//   is ignored: eve's default dispatches any mention.
// - An issue opened or labelled with `factory` starts an unattended run.
// - A failed GitHub Actions check suite on a pull request starts an unattended
//   CI triage.
// Unattended runs act as a fixed principal, not the person who labelled the
// issue, and can't wait for approvals (agent/lib/trust.ts, agent/lib/approval.ts).
const BOT_NAME = "climb-factory"
const FACTORY_LABEL = "factory"

/** Label names from the raw `issues` webhook payload (`issue.labels[].name`). */
const issueLabels = (raw: unknown): Array<string> => {
  const issue = typeof raw === "object" && raw !== null ? (raw as { issue?: unknown }).issue : undefined
  const labels = typeof issue === "object" && issue !== null ? (issue as { labels?: unknown }).labels : undefined
  if (!Array.isArray(labels)) return []
  return labels.flatMap((label: unknown) => {
    const name = typeof label === "object" && label !== null ? (label as { name?: unknown }).name : undefined
    return typeof name === "string" ? [name] : []
  })
}

export default githubChannel({
  botName: BOT_NAME,
  onComment: (ctx, comment) =>
    mentionsBot(comment, BOT_NAME) && isTrustedAssociation(comment.raw)
      ? { auth: stampTrusted(defaultGitHubAuth(ctx)) }
      : null,
  onIssue: (ctx, issue) => {
    const labelled = issueLabels(issue.raw).includes(FACTORY_LABEL)
    const relevant = issue.action === "opened" || issue.action === "labeled"
    return relevant && labelled
      ? {
          auth: stampAutonomous(defaultGitHubAuth(ctx), issue.issueNumber),
          context: [
            `Issue #${issue.issueNumber} was labelled \`factory\`. This run is unattended: nobody can answer approvals. Plan it, implement it on a factory/ branch, run verify until it passes, and open a draft pull request that closes the issue.`,
          ],
        }
      : null
  },
  onCheckSuite: (ctx, suite) => {
    const pullRequest = suite.pullRequests[0]
    return suite.action === "completed" &&
      suite.conclusion === "failure" &&
      suite.app.slug === "github-actions" &&
      pullRequest !== undefined
      ? {
          auth: stampAutonomous(defaultGitHubAuth(ctx), pullRequest),
          context: [
            `CI failed on PR #${pullRequest}: check suite ${suite.checkSuiteId} at ${suite.headSha}. This run is unattended. Load the ci-triage skill.`,
          ],
        }
      : null
  },
})
