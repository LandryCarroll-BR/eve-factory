import { callGitHubApi } from "eve/channels/github"
import { defineSchedule } from "eve/schedules"
import { listIssueComments } from "../lib/intake"
import { FACTORY_REPOSITORY, needsStaleNotice, staleComment, stalePullRequests } from "../lib/sweeps"

// Mondays 15:00 UTC: one reminder on each factory PR that nobody has touched
// for a week (agent/lib/sweeps.ts). Code only: no model turn, no sandbox.
// Comments go out as the GitHub App, so the marker check can trust its
// author. Needs GITHUB_APP_INSTALLATION_ID (from the App's installation page,
// github.com/settings/installations/<id>) next to the App's other env vars.

const repoPath = `/repos/${FACTORY_REPOSITORY.owner}/${FACTORY_REPOSITORY.name}`

const sweep = async (installationId: number) => {
  const get = async (path: string) => (await callGitHubApi<unknown>({ installationId, method: "GET", path })).body
  const stale = stalePullRequests(await get(`${repoPath}/pulls?state=open&per_page=100`), Date.now())
  for (const pullRequest of stale) {
    try {
      if (!needsStaleNotice(await listIssueComments(get, FACTORY_REPOSITORY, pullRequest))) continue
      await callGitHubApi({
        installationId,
        method: "POST",
        path: `${repoPath}/issues/${pullRequest}/comments`,
        body: { body: staleComment() },
      })
      console.info(`Stale-PR sweep: reminded PR #${pullRequest}`)
    } catch (error) {
      console.warn(`Stale-PR sweep: PR #${pullRequest} failed`, error)
    }
  }
}

export default defineSchedule({
  cron: "0 15 * * 1",
  timezone: "UTC",
  run({ waitUntil }) {
    const installationId = Number(process.env.GITHUB_APP_INSTALLATION_ID)
    if (!Number.isSafeInteger(installationId) || installationId <= 0) {
      console.warn("Stale-PR sweep skipped: GITHUB_APP_INSTALLATION_ID is not set")
      return
    }
    waitUntil(sweep(installationId))
  },
})
