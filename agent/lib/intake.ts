import { FACTORY_BRANCH_PREFIX } from "./checkout"

// Reading raw GitHub webhook payloads for the channel's intake decisions
// (agent/channels/github.ts). Kept here so they can be tested.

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
