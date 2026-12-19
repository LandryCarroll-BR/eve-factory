// Checking out a pull request's head in the factory sandbox, for GitHub turns.
//
// eve's GitHub channel checks the repo out itself on every turn, but it also
// replaces the sandbox network policy with one that allows every host and
// carries only the App's token on github.com. That undoes the egress allowlist
// and the GH_TOKEN auth that agent/sandbox.ts set, so `gh pr create` fails. The
// channel replaces that step with this one, which uses the auth already there.

/** What `gh pr view --json headRefName,isCrossRepository` says about a PR. */
export interface PullRequestHead {
  readonly headRefName: string
  readonly isCrossRepository: boolean
}

/** Branches the factory may push to: its own. */
export const FACTORY_BRANCH_PREFIX = "factory/"

const SAFE_REF = /^[A-Za-z0-9._/-]+$/

/** Whether the factory may work on (and push to) this PR's head branch. */
export const isFactoryHead = (head: PullRequestHead): boolean =>
  !head.isCrossRepository &&
  head.headRefName.startsWith(FACTORY_BRANCH_PREFIX) &&
  SAFE_REF.test(head.headRefName) &&
  !head.headRefName.includes("..")

/** Reads the PR's head with the sandbox's `gh`. */
export const prHeadCommand = (pullRequest: number): string =>
  `gh pr view ${pullRequest} --json headRefName,isCrossRepository`

/**
 * The shell command that puts the PR's head in the working tree. It changes
 * nothing while there are uncommitted changes, so a later turn in the same
 * session never loses work.
 *
 * - A `factory/*` branch in this repo is checked out as that branch, so commits
 *   push straight to the PR. If it is already checked out, it fast-forwards.
 * - Any other head (a person's branch, a fork) is checked out detached, to read
 *   and review. The factory doesn't push to branches it doesn't own.
 */
export const checkoutCommand = (pullRequest: number, head: PullRequestHead): string => {
  const clean = `git diff --quiet && git diff --cached --quiet`
  if (isFactoryHead(head)) {
    const branch = head.headRefName
    return [
      `${clean} || exit 0`,
      `git fetch -q origin "${branch}"`,
      `if [ "$(git rev-parse --abbrev-ref HEAD)" = "${branch}" ]; then git merge -q --ff-only "origin/${branch}"; else git checkout -q -B "${branch}" "origin/${branch}"; fi`,
    ].join(" && ")
  }
  return [
    `${clean} || exit 0`,
    `git fetch -q origin "pull/${pullRequest}/head"`,
    `git checkout -q --detach FETCH_HEAD`,
  ].join(" && ")
}

/** Parses `gh pr view --json headRefName,isCrossRepository` output. */
export const parsePullRequestHead = (stdout: string): PullRequestHead | null => {
  try {
    const json: unknown = JSON.parse(stdout)
    if (typeof json !== "object" || json === null) return null
    const { headRefName, isCrossRepository } = json as Record<string, unknown>
    return typeof headRefName === "string" && typeof isCrossRepository === "boolean"
      ? { headRefName, isCrossRepository }
      : null
  } catch {
    return null
  }
}
