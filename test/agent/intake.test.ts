import { describe, expect, it } from "vitest"
import { checkoutCommand, isFactoryHead, parsePullRequestHead } from "../../agent/lib/checkout.ts"
import {
  CI_FIX_LIMIT_MARKER,
  CI_FIX_MARKER,
  ciFixAttemptComment,
  ciFixDecision,
  ciFixLimitComment,
  countMarkedComments,
  isFactoryCheckSuite,
  issueLabels,
} from "../../agent/lib/intake.ts"

// Fixtures are shaped like eve's normalized `raw`: the webhook's `check_suite`
// and `issue` objects, not the whole payload.
const suite = (headBranch: string | null, pullRequests: Array<unknown> = []) => ({
  head_branch: headBranch,
  conclusion: "failure",
  pull_requests: pullRequests,
})
const pr = (headRepo: number, baseRepo: number) => ({ head: { repo: { id: headRepo } }, base: { repo: { id: baseRepo } } })

describe("isFactoryCheckSuite", () => {
  it("accepts a factory branch in this repository", () => {
    expect(isFactoryCheckSuite(suite("factory/fix-grade-label", [pr(1, 1)]))).toBe(true)
  })
  it("ignores a person's branch", () => {
    expect(isFactoryCheckSuite(suite("landry/try-something", [pr(1, 1)]))).toBe(false)
  })
  it("ignores a fork, even on a factory/ branch name", () => {
    expect(isFactoryCheckSuite(suite("factory/evil", [pr(2, 1)]))).toBe(false)
  })
  it("ignores payloads without a branch", () => {
    expect(isFactoryCheckSuite(suite(null))).toBe(false)
    expect(isFactoryCheckSuite({})).toBe(false)
    // The whole webhook payload is not what eve passes as raw.
    expect(isFactoryCheckSuite({ check_suite: suite("factory/a") })).toBe(false)
    expect(isFactoryCheckSuite(null)).toBe(false)
  })
})

describe("issueLabels", () => {
  it("reads label names", () => {
    expect(issueLabels({ number: 12, labels: [{ name: "factory" }, { name: "bug" }, { id: 3 }] })).toEqual(["factory", "bug"])
  })
  it("is empty for odd payloads", () => {
    expect(issueLabels({})).toEqual([])
    expect(issueLabels({ labels: "factory" })).toEqual([])
    // The whole webhook payload is not what eve passes as raw.
    expect(issueLabels({ issue: { labels: [{ name: "factory" }] } })).toEqual([])
  })
})

describe("PR checkout", () => {
  const factory = { headRefName: "factory/feat-wall-angle", isCrossRepository: false }
  const person = { headRefName: "landry/wip", isCrossRepository: false }
  const fork = { headRefName: "factory/feat-wall-angle", isCrossRepository: true }

  it("works on the factory's own branches only", () => {
    expect(isFactoryHead(factory)).toBe(true)
    expect(isFactoryHead(person)).toBe(false)
    expect(isFactoryHead(fork)).toBe(false)
    expect(isFactoryHead({ headRefName: 'factory/x"; rm -rf /', isCrossRepository: false })).toBe(false)
    expect(isFactoryHead({ headRefName: "factory/../main", isCrossRepository: false })).toBe(false)
  })

  it("checks out a factory branch as that branch, so pushes update the PR", () => {
    const command = checkoutCommand(3, factory)
    expect(command).toContain('git checkout -q -B "factory/feat-wall-angle" "origin/factory/feat-wall-angle"')
    expect(command).toContain('git merge -q --ff-only "origin/factory/feat-wall-angle"')
  })

  it("checks out anyone else's head detached", () => {
    for (const head of [person, fork]) {
      const command = checkoutCommand(7, head)
      expect(command).toContain('git fetch -q origin "pull/7/head"')
      expect(command).toContain("git checkout -q --detach FETCH_HEAD")
      expect(command).not.toContain("-B")
    }
  })

  it("leaves a dirty working tree alone", () => {
    for (const head of [factory, person]) {
      expect(checkoutCommand(3, head).startsWith("git diff --quiet && git diff --cached --quiet || exit 0 && ")).toBe(true)
    }
  })

  it("parses gh pr view output", () => {
    expect(parsePullRequestHead('{"headRefName":"factory/a","isCrossRepository":false}')).toEqual({
      headRefName: "factory/a",
      isCrossRepository: false,
    })
    expect(parsePullRequestHead("not json")).toBeNull()
    expect(parsePullRequestHead('{"headRefName":"a"}')).toBeNull()
  })
})

describe("CI-fix limit", () => {
  const bot = "climb-factory[bot]"
  const comment = (login: string, body: string) => ({ user: { login }, body })

  it("counts the bot's own marker comments", () => {
    const comments = [
      comment(bot, ciFixAttemptComment(1, "abcdef1234")),
      comment("Climb-Factory[bot]", ciFixAttemptComment(2, "123")),
      comment(bot, "Opened the PR."),
      comment(bot, ciFixLimitComment()),
    ]
    expect(countMarkedComments(comments, CI_FIX_MARKER, bot)).toBe(2)
    expect(countMarkedComments(comments, CI_FIX_LIMIT_MARKER, bot)).toBe(1)
  })
  it("ignores a marker pasted by anyone else", () => {
    expect(countMarkedComments([comment("someone", CI_FIX_MARKER)], CI_FIX_MARKER, bot)).toBe(0)
  })
  it("is zero for odd payloads", () => {
    expect(countMarkedComments(null, CI_FIX_MARKER, bot)).toBe(0)
    expect(countMarkedComments({ body: CI_FIX_MARKER }, CI_FIX_MARKER, bot)).toBe(0)
    expect(countMarkedComments([{ body: CI_FIX_MARKER }, null, "x"], CI_FIX_MARKER, bot)).toBe(0)
  })
  it("allows two attempts, then posts the limit notice once", () => {
    expect(ciFixDecision({ attempts: 0, limitPosted: false })).toEqual({ kind: "attempt", attempt: 1 })
    expect(ciFixDecision({ attempts: 1, limitPosted: false })).toEqual({ kind: "attempt", attempt: 2 })
    expect(ciFixDecision({ attempts: 2, limitPosted: false })).toEqual({ kind: "limit", postNotice: true })
    expect(ciFixDecision({ attempts: 2, limitPosted: true })).toEqual({ kind: "limit", postNotice: false })
    expect(ciFixDecision({ attempts: 5, limitPosted: true })).toEqual({ kind: "limit", postNotice: false })
  })
  it("doesn't let the limit notice count as an attempt", () => {
    expect(ciFixLimitComment()).not.toContain(CI_FIX_MARKER)
    expect(ciFixAttemptComment(1, "abc")).not.toContain(CI_FIX_LIMIT_MARKER)
  })
})
