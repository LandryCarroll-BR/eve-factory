import { spawnSync } from "node:child_process"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// `bun run discovery`: fails unless eve discovers the agent cleanly. Adapted
// from Foreman's scripts/check-discovery.ts. `eve info` exits 0 even when the
// agent fails to compile, so this reads its JSON report instead of the exit code.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")

interface InfoReport {
  readonly status?: string
  readonly diagnostics?: { readonly errors?: number; readonly warnings?: number }
  readonly tools?: ReadonlyArray<string>
  readonly subagents?: ReadonlyArray<string>
}

const result = spawnSync("node", [join(root, "node_modules/eve/bin/eve.js"), "info", "--json"], {
  cwd: root,
  encoding: "utf8",
  env: { EVE_TELEMETRY_DISABLED: "1", ...process.env },
  maxBuffer: 64 * 1024 * 1024,
})

let report: InfoReport
try {
  report = JSON.parse(result.stdout) as InfoReport
} catch {
  console.error(`eve info did not print a report (exit ${result.status}).\n${(result.stderr || result.stdout).slice(-2000)}`)
  process.exit(1)
}

const errors = report.diagnostics?.errors ?? 0
const warnings = report.diagnostics?.warnings ?? 0
const summary = `status ${report.status ?? "unknown"}, ${errors} error(s), ${warnings} warning(s); ${report.tools?.length ?? 0} tools, ${report.subagents?.length ?? 0} subagents`

if (report.status === "ready" && errors === 0 && warnings === 0) {
  console.log(`eve discovery is clean: ${summary}`)
} else {
  console.error(`eve discovery is not clean: ${summary}\nRun "bunx eve info" for the diagnostics.`)
  process.exitCode = 1
}
