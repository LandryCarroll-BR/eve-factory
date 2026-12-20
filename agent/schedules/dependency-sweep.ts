import { defineSchedule } from "eve/schedules"

// Mondays 14:00 UTC: an unattended run that updates dependencies within what
// @effect/tsgo supports, and opens a draft PR when there is anything to do.
// A scheduled run acts as the app's own identity, which agent/lib/trust.ts
// treats as unattended: approvals are denied, draft PRs allowed. Red CI on the
// PR falls under the CI-fix limit like any factory PR.

export default defineSchedule({
  cron: "0 14 * * 1",
  timezone: "UTC",
  content: `Weekly dependency sweep. This run is scheduled and unattended: nobody can answer approvals, and nobody reads your reply. The draft PR is the only output.

1. If an open pull request already exists on a \`factory/chore-deps-\` branch (\`gh pr list --state open --json headRefName,number,url\`), stop: a person hasn't reviewed last week's yet.
2. In /workspace, list what is out of date with \`bun outdated\` (run it at the root; it covers the workspace).
3. TypeScript is pinned (CLAUDE.md) to a version \`@effect/tsgo\` supports. Check \`npm view @effect/tsgo peerDependencies\` and the latest \`@effect/tsgo\` release. Move TypeScript only to a version that \`@effect/tsgo\` supports, and update the two together. If unsure, leave both alone.
4. Skip any major-version bump (except \`alchemy\`, \`@alchemy.run/*\`, \`effect\` and \`eve\` prereleases, which this repository tracks closely). List skipped majors in the PR body under "Needs a person".
5. If nothing is left to update, stop without a PR.
6. Otherwise, hand the change to \`run_pipeline\` with the request "Update dependencies: <list>", on branch \`factory/chore-deps-<YYYY-MM-DD>\`, and open a draft PR as usual. The PR body lists each package with its old and new version, and links to the release notes you read.`,
})
