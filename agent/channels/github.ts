import { defaultGitHubAuth, githubChannel } from "eve/channels/github"

// GitHub intake. Not live yet: it needs a GitHub App (GITHUB_APP_ID,
// GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET) whose webhook points at
// https://<deployment>/eve/v1/github, subscribed to issue_comment,
// pull_request_review_comment, issues and check_suite, and an `eve deploy`.
//
// - `@climb-factory` in an issue or PR comment starts or continues a session.
// - An issue opened or labelled with `factory` starts one on its own.
// - A failed GitHub Actions check suite on a pull request starts a CI triage.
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
  botName: "climb-factory",
  onIssue: (ctx, issue) => {
    const labelled = issueLabels(issue.raw).includes(FACTORY_LABEL)
    const relevant = issue.action === "opened" || issue.action === "labeled"
    return relevant && labelled
      ? {
          auth: defaultGitHubAuth(ctx),
          context: [
            "This issue was labelled `factory`. Plan it, implement it on a factory/ branch, run verify until it passes, and open a draft pull request that closes the issue.",
          ],
        }
      : null
  },
  onCheckSuite: (ctx, suite) =>
    suite.action === "completed" &&
    suite.conclusion === "failure" &&
    suite.app.slug === "github-actions" &&
    suite.pullRequests.length > 0
      ? {
          auth: defaultGitHubAuth(ctx),
          context: [
            `CI failed: check suite ${suite.checkSuiteId} at ${suite.headSha}. Load the ci-triage skill.`,
          ],
        }
      : null,
})
