import type { SessionAuthContext } from "eve/context"
import type { ApprovalContext } from "eve/tools/approval"
import { describe, expect, it } from "vitest"
import { factoryApproval, implementerApproval, readOnlyApproval } from "../../agent/lib/approval.ts"
import {
  intakeIssueNumber,
  isAutonomous,
  isTrusted,
  isTrustedAssociation,
  mentionsBot,
  stampAutonomous,
  stampTrusted,
} from "../../agent/lib/trust.ts"

const person: SessionAuthContext = {
  attributes: {},
  authenticator: "github",
  principalId: "github:123",
  principalType: "user",
}
const unattended = stampAutonomous(person, 42)

// The policy reads only the tool call and the current caller. Outside a real
// session `once()` has no ledger to read and always asks.
const decideWith = (policy: typeof factoryApproval) => (auth: SessionAuthContext | null, toolName: string, toolInput: Record<string, unknown>) =>
  policy({
    toolName,
    toolInput,
    callId: "call-1",
    abortSignal: new AbortController().signal,
    session: { id: "s-1", auth: { current: auth, initiator: auth }, turn: { id: "t-1" } },
  } as unknown as ApprovalContext)
const decide = decideWith(factoryApproval)

const bash = (auth: SessionAuthContext | null, command: string) => decide(auth, "bash", { command })
const kind = (status: unknown) => (typeof status === "object" && status !== null ? (status as { type: string }).type : status)

describe("factoryApproval", () => {
  describe.each([
    ["attended", person],
    ["unattended", unattended],
  ])("%s", (_, auth) => {
    it.each([
      "git push origin main",
      "git push -u origin HEAD:main",
      "git push --force origin factory/feat-x",
      "git push origin +factory/feat-x",
      "git push origin --delete factory/feat-x",
      "gh pr merge 12 --squash",
      "bun run deploy",
      "bun run verify",
      "cd packages/domain && bun run verify",
      "bunx alchemy deploy --stage prod",
      "vercel deploy --prod",
      "eve deploy",
    ])("denies %s", (command) => {
      expect(kind(bash(auth, command))).toBe("denied")
    })

    it.each(["git push -u origin factory/feat-wall-angle", "bun run plan", "gh pr view 12", "ls"])(
      "leaves %s alone",
      (command) => {
        expect(bash(auth, command)).toBeUndefined()
      },
    )

    it("leaves ordinary file edits alone", () => {
      expect(decide(auth, "edit_file", { path: "packages/domain/src/Climbing.model.ts" })).toBeUndefined()
    })
  })

  describe("attended", () => {
    it.each(["gh pr ready 12", "gh issue close 3", "gh pr close 12"])("asks before %s", (command) => {
      expect(bash(person, command)).toBe("user-approval")
    })

    it("asks before opening a pull request", () => {
      expect(bash(person, 'gh pr create --draft --title "x" --body "y"')).toBe("user-approval")
    })

    it.each(["alchemy.run.ts", "stages.ts", ".github/workflows/ci.yml", ".env.local", "agent/agent.ts"])(
      "asks before editing %s",
      (path) => {
        expect(decide(person, "write_file", { path })).toBe("user-approval")
      },
    )
  })

  describe("unattended", () => {
    it.each(["gh pr ready 12", "gh issue close 3"])("denies %s instead of parking", (command) => {
      expect(kind(bash(unattended, command))).toBe("denied")
    })

    it("opens a draft pull request without asking", () => {
      expect(kind(bash(unattended, 'gh pr create --draft --title "x" --body "Closes #42"'))).toBe("approved")
    })

    it("refuses a non-draft pull request", () => {
      expect(kind(bash(unattended, 'gh pr create --title "x" --body "y"'))).toBe("denied")
    })

    it("denies sensitive edits instead of parking", () => {
      expect(kind(decide(unattended, "edit_file", { path: ".github/workflows/ci.yml" }))).toBe("denied")
    })
  })

  describe("repo brain", () => {
    it.each(["brain__save_memory", "brain__remove_memory"])("denies %s on unattended runs", (tool) => {
      expect(kind(decide(unattended, tool, { text: "x", index: 0 }))).toBe("denied")
    })

    it.each(["brain__save_memory", "brain__remove_memory"])("lets attended runs call %s", (tool) => {
      expect(decide(person, tool, { text: "x", index: 0 })).toBeUndefined()
    })

    it("leaves another slot's save tool alone", () => {
      expect(decide(unattended, "notes__save_memory", { text: "x" })).toBeUndefined()
    })
  })

  describe("deploy station", () => {
    it("denies deploy on unattended runs", () => {
      expect(kind(decide(unattended, "deploy", { ref: "main" }))).toBe("denied")
    })

    it("lets attended runs call deploy, which asks for itself", () => {
      expect(decide(person, "deploy", { ref: "main" })).toBeUndefined()
    })
  })
})

describe("trust", () => {
  it("stamps unattended runs as the fixed principal, with the intake issue", () => {
    expect(isAutonomous(unattended)).toBe(true)
    expect(unattended.principalId).not.toBe(person.principalId)
    expect(intakeIssueNumber(unattended)).toBe(42)
    expect(isAutonomous(person)).toBe(false)
    expect(intakeIssueNumber(person)).toBeNull()
  })

  it("treats a scheduled run (the app's own identity) as unattended", () => {
    const schedule: SessionAuthContext = {
      attributes: {},
      authenticator: "app",
      principalId: "eve:app",
      principalType: "runtime",
    }
    expect(isAutonomous(schedule)).toBe(true)
    expect(intakeIssueNumber(schedule)).toBeNull()
    expect(kind(bash(schedule, "gh pr ready 12"))).toBe("denied")
    expect(kind(bash(schedule, "gh pr create --draft --title x --body y"))).toBe("approved")
    expect(kind(decide(schedule, "brain__save_memory", { content: "x" }))).toBe("denied")
  })

  it("marks trusted callers", () => {
    expect(isTrusted(stampTrusted(person))).toBe(true)
    expect(isTrusted(person)).toBe(false)
  })

  it.each([
    ["OWNER", true],
    ["MEMBER", true],
    ["COLLABORATOR", true],
    ["CONTRIBUTOR", false],
    ["FIRST_TIME_CONTRIBUTOR", false],
    ["NONE", false],
    [undefined, false],
  ])("author_association %s → trusted %s", (association, trusted) => {
    expect(isTrustedAssociation({ author_association: association })).toBe(trusted)
  })

  const human = { login: "someone", type: "User", id: 1, htmlUrl: undefined, url: undefined }
  it.each([
    ["@climb-factory add a wall angle", true],
    ["Hey @Climb-Factory, please look", true],
    ["> @climb-factory quoted\nthanks", false],
    ["@climb-factory-bot is someone else", false],
    ["no mention here", false],
    ["<!-- eve:github:progress --> @climb-factory", false],
  ])("mention in %j → %s", (body, expected) => {
    expect(mentionsBot({ author: human, body }, "climb-factory")).toBe(expected)
  })

  it("ignores bots", () => {
    expect(mentionsBot({ author: { ...human, type: "Bot" }, body: "@climb-factory" }, "climb-factory")).toBe(false)
  })
})

describe("station policies", () => {
  const readOnly = decideWith(readOnlyApproval)
  const implementer = decideWith(implementerApproval)

  describe.each([
    ["attended", person],
    ["unattended", unattended],
  ])("%s", (_, auth) => {
    it.each(["write_file", "edit_file"])("read-only stations can't %s", (tool) => {
      expect(kind(readOnly(auth, tool, { path: "packages/domain/src/x.ts", content: "" }))).toBe("denied")
    })

    it.each([
      "git commit -m wip",
      "git push -u origin factory/feat-x",
      "git checkout -b factory/feat-x",
      "git reset --hard HEAD~1",
      "gh pr create --draft --title x --body y",
      "gh pr comment 12 --body hi",
      "gh api -X DELETE repos/o/r/git/refs/heads/x",
    ])("read-only stations can't run %j", (command) => {
      expect(kind(readOnly(auth, "bash", { command }))).toBe("denied")
    })

    it.each([
      "git fetch origin",
      "git worktree add --detach /tmp/review-abc origin/factory/feat-x",
      "git diff origin/main...origin/factory/feat-x",
      "git log --oneline -5",
      "gh pr view 12 --json headRefName",
      "cat AGENTS.md",
    ])("read-only stations may run %j", (command) => {
      expect(readOnly(auth, "bash", { command })).toBeUndefined()
    })

    it.each(["gh pr create --draft --title x --body y", "gh pr create --title x"])(
      "the implementer can't open a PR: %j",
      (command) => {
        expect(kind(implementer(auth, "bash", { command }))).toBe("denied")
      },
    )

    it.each(["git checkout -b factory/feat-x", "git commit -m 'Add wall angle'", "git push -u origin factory/feat-x"])(
      "the implementer may run %j",
      (command) => {
        expect(implementer(auth, "bash", { command })).toBeUndefined()
      },
    )

    it("the implementer keeps the factory's denials", () => {
      expect(kind(implementer(auth, "bash", { command: "git push origin main" }))).toBe("denied")
    })
  })
})
