import { FACTORY_BRANCH_PREFIX } from "./checkout"

// Reading raw GitHub webhook payloads for the channel's intake decisions
// (agent/channels/github.ts). Kept here so they can be tested.

/** Label names from the raw `issues` webhook payload (`issue.labels[].name`). */
export const issueLabels = (raw: unknown): Array<string> => {
  const issue = typeof raw === "object" && raw !== null ? (raw as { issue?: unknown }).issue : undefined
  const labels = typeof issue === "object" && issue !== null ? (issue as { labels?: unknown }).labels : undefined
  if (!Array.isArray(labels)) return []
  return labels.flatMap((label: unknown) => {
    const name = typeof label === "object" && label !== null ? (label as { name?: unknown }).name : undefined
    return typeof name === "string" ? [name] : []
  })
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined

/**
 * Whether a `check_suite` webhook payload ran on one of the factory's own
 * branches in this repository: `check_suite.head_branch` starts with
 * `factory/`, and no listed pull request comes from another repository.
 */
export const isFactoryCheckSuite = (raw: unknown): boolean => {
  const suite = asRecord(asRecord(raw)?.check_suite)
  const branch = suite?.head_branch
  if (typeof branch !== "string" || !branch.startsWith(FACTORY_BRANCH_PREFIX)) return false
  const pullRequests = Array.isArray(suite?.pull_requests) ? suite.pull_requests : []
  return pullRequests.every((pr: unknown) => {
    const headRepo = asRecord(asRecord(asRecord(pr)?.head)?.repo)?.id
    const baseRepo = asRecord(asRecord(asRecord(pr)?.base)?.repo)?.id
    return headRepo === undefined || headRepo === baseRepo
  })
}
