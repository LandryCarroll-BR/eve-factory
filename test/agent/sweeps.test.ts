import { describe, expect, it } from "vitest"
import { BOT_LOGIN } from "../../agent/lib/intake.ts"
import { STALE_MARKER, needsStaleNotice, staleComment, stalePullRequests } from "../../agent/lib/sweeps.ts"

const NOW = Date.parse("2026-12-28T15:00:00Z")
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString()

// Shaped like a page of `GET /repos/{o}/{r}/pulls`.
const pull = (number: number, ref: string, updatedDaysAgo: number, headRepo = 1, baseRepo = 1) => ({
  number,
  state: "open",
  updated_at: daysAgo(updatedDaysAgo),
  head: { ref, repo: { id: headRepo } },
  base: { repo: { id: baseRepo } },
})

describe("stalePullRequests", () => {
  it("picks factory PRs untouched for a week", () => {
    expect(stalePullRequests([pull(1, "factory/feat-x", 8), pull(2, "factory/fix-y", 7)], NOW)).toEqual([1, 2])
  })
  it("skips recent activity", () => {
    expect(stalePullRequests([pull(1, "factory/feat-x", 6)], NOW)).toEqual([])
  })
  it("skips a person's branch and a fork's factory/ branch", () => {
    expect(stalePullRequests([pull(1, "landry/try", 30), pull(2, "factory/feat-x", 30, 9, 1)], NOW)).toEqual([])
  })
  it("ignores a body that isn't a list, and malformed entries", () => {
    expect(stalePullRequests({ message: "Bad credentials" }, NOW)).toEqual([])
    expect(stalePullRequests([null, { number: 3 }], NOW)).toEqual([])
  })
})

describe("needsStaleNotice", () => {
  const comment = (login: string, body: string) => ({ user: { login }, body })
  it("reminds once: not after the bot's own marked comment", () => {
    expect(needsStaleNotice([])).toBe(true)
    expect(needsStaleNotice([comment(BOT_LOGIN, staleComment())])).toBe(false)
  })
  it("doesn't count a marker pasted by someone else", () => {
    expect(needsStaleNotice([comment("someone", `copied ${STALE_MARKER}`)])).toBe(true)
  })
})
