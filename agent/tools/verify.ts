import type { SandboxSession } from "eve/sandbox"
import { defineTool } from "eve/tools"
import { z } from "zod"

// The repository's definition of done, run in the session's checkout. Each step
// stops the run when it fails, and only the lines that explain the failure go
// back to the model.
const STEPS = [
  { step: "typecheck", command: "bun run typecheck" },
  { step: "test", command: "bun run test" },
  // Plans the Alchemy stack: no Cloudflare credentials, no deploy. `plan` only
  // needs a passphrase to be set.
  { step: "plan", command: "APP_PASSPHRASE=factory-verify FACTORY_AGENT_TOKEN=factory-verify-agent-token-0123456789abcdef bun run plan" },
  // The domain rules check (Alchemy Domain Verify, about a minute). It runs
  // only when the change touches packages/domain, or when asked for. The
  // sandbox isn't CI, so it writes new rules into the lock file for the change
  // to commit; under CI an unlocked rule fails (.github/workflows/verify.yml).
  // The shell can't run it (agent/lib/approval.ts), so this is the only way in.
  { step: "domain", command: "bun run verify" },
] as const

const LOCK_FILE = "packages/domain/test/Climbing.lock.json"

/** Paths whose change can change a domain rule. Keep in step with verify.yml. */
const DOMAIN_PATH = /^(packages\/domain\/|bun\.lock$)/

/**
 * Files changed against the base branch: committed, staged, unstaged and
 * untracked. Null when git can't say, and then the domain check runs.
 */
const changedFiles = async (sandbox: Pick<SandboxSession, "run">) => {
  const base = process.env.FACTORY_BASE_BRANCH ?? "main"
  const result = await sandbox.run({
    // From the merge base, so commits that landed on the base since the branch
    // started don't count; plain `git diff origin/<base>` would include them.
    command: `git diff --name-only "$(git merge-base "origin/${base}" HEAD)" && git ls-files --others --exclude-standard`,
  })
  if (result.exitCode !== 0) return null
  return String(result.stdout).split("\n").map((line) => line.trim()).filter((line) => line.length > 0)
}

type Step = (typeof STEPS)[number]["step"]

const FAILURE_LINE = /error|fail|✗|×|FAIL|TS\d{4}|expected|received|assert|panic|exception/i
const MAX_LINES = 80

/** Keep the lines that explain a failure, or the tail of the output. */
const failureLines = (output: string): Array<string> => {
  const lines = output.split("\n").map((line) => line.trimEnd()).filter((line) => line.length > 0)
  const matching = lines.filter((line) => FAILURE_LINE.test(line))
  const picked = matching.length > 0 ? matching : lines.slice(-MAX_LINES)
  return picked.slice(0, MAX_LINES).map((line) => (line.length > 400 ? `${line.slice(0, 400)}…` : line))
}

export default defineTool({
  description:
    "Check the repository: typecheck, tests, an Alchemy stack plan (no deploy), then the domain rules check when packages/domain changed. Run it after every change and before pushing. Optionally run only some steps.",
  inputSchema: z.object({
    steps: z
      .array(z.enum(["typecheck", "test", "plan", "domain"]))
      .optional()
      .describe(
        "Steps to run, in order. Omit to run typecheck, test and plan, plus domain when the change touches packages/domain.",
      ),
  }),
  async execute({ steps }, ctx) {
    const sandbox = await ctx.getSandbox()
    let skipped: Array<Step> = []
    if (steps === undefined) {
      const changed = await changedFiles(sandbox)
      if (changed !== null && !changed.some((file) => DOMAIN_PATH.test(file))) skipped = ["domain"]
    }
    const selected = STEPS.filter(({ step }) => (steps === undefined ? !skipped.includes(step) : steps.includes(step)))
    const passed: Array<Step> = []
    for (const { step, command } of selected) {
      const result = await sandbox.run({ command })
      if (result.exitCode !== 0) {
        return {
          ok: false as const,
          passed,
          failedStep: step,
          command,
          exitCode: result.exitCode,
          failures: failureLines(`${result.stdout}\n${result.stderr}`),
        }
      }
      passed.push(step)
    }
    // Verify adds new rules to the lock outside CI; the change has to carry it.
    const lock = passed.includes("domain")
      ? await sandbox.run({ command: `git status --porcelain -- ${LOCK_FILE}` })
      : null
    const lockChanged = lock !== null && lock.exitCode === 0 && String(lock.stdout).trim().length > 0
    return { ok: true as const, passed, skipped, lockChanged }
  },
  toModelOutput(output) {
    if (output.ok) {
      return {
        type: "text",
        value: [
          `verify passed: ${output.passed.join(", ")}.`,
          output.skipped.includes("domain") ? "Skipped domain: nothing under packages/domain changed." : "",
          output.lockChanged
            ? `${LOCK_FILE} now locks new rules: commit it with the change. CI fails on rules that aren't locked.`
            : "",
        ]
          .filter((line) => line.length > 0)
          .join(" "),
      }
    }
    return {
      type: "error-text",
      value: [
        `verify failed at ${output.failedStep} (\`${output.command}\`, exit ${output.exitCode}).`,
        output.passed.length > 0 ? `Passed before it: ${output.passed.join(", ")}.` : "",
        "Relevant output:",
        ...output.failures,
      ]
        .filter((line) => line.length > 0)
        .join("\n"),
    }
  },
})
