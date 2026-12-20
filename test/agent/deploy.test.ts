import { describe, expect, it } from "vitest"
import { appUrl } from "../../stages.ts"
import {
  APP_URL,
  approvalPrompt,
  changedFiles,
  ciState,
  commitsAhead,
  type DeployTarget,
  findDispatchedRun,
  lastDeployedSha,
  refProblem,
  runState,
  sensitiveChanges,
  workflowChanges,
} from "../../agent/lib/deploy.ts"

const SHA = "0123456789abcdef0123456789abcdef01234567"

describe("APP_URL", () => {
  it("is prod's app URL from stages.ts", () => {
    expect(APP_URL).toBe(appUrl("prod"))
  })
})

describe("refProblem", () => {
  it.each(["main", "factory/feat-wall-angle"])("allows %s", (ref) => {
    expect(refProblem(ref)).toBeUndefined()
  })

  it.each(["develop", "factory/", "feature/x", "refs/heads/main", "factory/../main", "v1.0.0"])("refuses %s", (ref) => {
    expect(refProblem(ref)).toMatch(/Only main or a factory\/\* branch/)
  })
})

describe("ciState", () => {
  const run = (name: string, status: string, conclusion: string | null, startedAt = "2026-12-19T10:00:00Z") => ({
    name,
    status,
    conclusion,
    started_at: startedAt,
  })

  it("is success when the check job passed", () => {
    expect(ciState({ check_runs: [run("check", "completed", "success")] })).toBe("success")
  })

  it("is failed when it failed", () => {
    expect(ciState({ check_runs: [run("check", "completed", "failure")] })).toBe("failed")
  })

  it("is pending while it runs", () => {
    expect(ciState({ check_runs: [run("check", "in_progress", null)] })).toBe("pending")
  })

  it("is missing without a check job, ignoring other jobs", () => {
    expect(ciState({ check_runs: [run("verify", "completed", "success")] })).toBe("missing")
    expect(ciState(null)).toBe("missing")
  })

  it("trusts the newest run, so a passing re-run counts", () => {
    expect(
      ciState({
        check_runs: [
          run("check", "completed", "failure", "2026-12-19T10:00:00Z"),
          run("check", "completed", "success", "2026-12-19T11:00:00Z"),
        ],
      }),
    ).toBe("success")
  })
})

describe("compare helpers", () => {
  const compare = {
    ahead_by: 3,
    files: [{ filename: "packages/web/src/App.ts" }, { filename: ".github/workflows/deploy.yml" }, { filename: "alchemy.run.ts" }],
  }

  it("reads the files and the commit count", () => {
    expect(changedFiles(compare)).toEqual(["packages/web/src/App.ts", ".github/workflows/deploy.yml", "alchemy.run.ts"])
    expect(commitsAhead(compare)).toBe(3)
    expect(changedFiles(undefined)).toEqual([])
  })

  it("blocks a branch that changes .github/", () => {
    expect(workflowChanges(changedFiles(compare))).toEqual([".github/workflows/deploy.yml"])
    expect(workflowChanges(["packages/web/src/App.ts"])).toEqual([])
  })

  it("lists infra, CI and agent changes for the approval", () => {
    expect(sensitiveChanges([...changedFiles(compare), "agent/tools/deploy.ts"])).toEqual([
      ".github/workflows/deploy.yml",
      "alchemy.run.ts",
      "agent/tools/deploy.ts",
    ])
  })
})

describe("workflow runs", () => {
  const since = Date.parse("2026-12-19T12:00:00Z")
  const runs = {
    workflow_runs: [
      { id: 3, event: "workflow_dispatch", head_sha: "other", created_at: "2026-12-19T12:00:05Z", html_url: "u3" },
      { id: 2, event: "workflow_dispatch", head_sha: SHA, created_at: "2026-12-19T12:00:04Z", html_url: "u2", conclusion: null },
      { id: 1, event: "workflow_dispatch", head_sha: SHA, created_at: "2026-12-18T09:00:00Z", html_url: "u1", conclusion: "success" },
    ],
  }

  it("finds the run the dispatch started, not an older one on the same commit", () => {
    expect(findDispatchedRun(runs, SHA, since)).toEqual({ id: 2, url: "u2" })
    expect(findDispatchedRun({ workflow_runs: [runs.workflow_runs[2]] }, SHA, since)).toBeUndefined()
  })

  it("reads the last successful deploy's commit", () => {
    expect(lastDeployedSha(runs)).toBe(SHA)
    expect(lastDeployedSha({ workflow_runs: [] })).toBeUndefined()
  })

  it("reports whether a run finished", () => {
    expect(runState({ status: "in_progress" })).toEqual({ done: false })
    expect(runState({ status: "completed", conclusion: "failure", html_url: "u" })).toEqual({
      done: true,
      conclusion: "failure",
      url: "u",
    })
  })
})

describe("approvalPrompt", () => {
  const target: DeployTarget = { ref: "main", sha: SHA, deployedSha: "fedcba9876543210", commits: 4, sensitive: [] }

  it("names the ref, the commit and what changed since the last deploy", () => {
    const prompt = approvalPrompt(target)
    expect(prompt).toContain("Deploy `main` at 0123456 to production")
    expect(prompt).toContain("4 commit(s) since the last deploy (fedcba9)")
    expect(prompt).not.toContain("branch, not main")
  })

  it("flags sensitive files and branch deploys", () => {
    const prompt = approvalPrompt({ ...target, ref: "factory/feat-x", sensitive: ["alchemy.run.ts"] })
    expect(prompt).toContain("`alchemy.run.ts`")
    expect(prompt).toContain("the next deploy of main replaces it")
  })

  it("says when there is nothing to compare with, or nothing new", () => {
    expect(approvalPrompt({ ...target, deployedSha: undefined, commits: undefined })).toContain("No earlier deploy")
    expect(approvalPrompt({ ...target, deployedSha: SHA })).toContain("already deployed")
  })
})
