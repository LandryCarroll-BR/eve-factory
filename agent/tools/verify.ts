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
  { step: "plan", command: "APP_PASSPHRASE=factory-verify bun run plan" },
] as const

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
    "Check the repository: typecheck, tests, then an Alchemy stack plan (no deploy). Run it after every change and before opening a pull request. Optionally run only some steps.",
  inputSchema: z.object({
    steps: z
      .array(z.enum(["typecheck", "test", "plan"]))
      .optional()
      .describe("Steps to run, in order. Omit to run all three."),
  }),
  async execute({ steps }, ctx) {
    const sandbox = await ctx.getSandbox()
    const selected = STEPS.filter(({ step }) => steps === undefined || steps.includes(step))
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
    return { ok: true as const, passed }
  },
  toModelOutput(output) {
    if (output.ok) return { type: "text", value: `verify passed: ${output.passed.join(", ")}` }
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
