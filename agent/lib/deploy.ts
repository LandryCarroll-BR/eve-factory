import { SENSITIVE_PATH } from "./paths"
import { FACTORY_BRANCH_PREFIX } from "./checkout"

// The deploy station (agent/tools/deploy.ts). The parts that decide, kept
// here so they can be tested; the tool does the GitHub calls. A deploy is a
// run of .github/workflows/deploy.yml, which holds the Cloudflare token and the
// app's secrets: they never reach the sandbox, the model or Vercel.

/** The workflow a deploy dispatches. */
export const DEPLOY_WORKFLOW = "deploy.yml"

/** The CI job (.github/workflows/ci.yml) that must be green on the deployed commit. */
export const DEPLOY_CHECK = "check"

/**
 * The deployed Climb Log: `appUrl("prod")` from stages.ts at the repo root,
 * written out because the agent's bundle imports nothing outside agent/. A
 * test (test/agent/deploy.test.ts) keeps the two in step.
 */
export const APP_URL = "https://climb-log.carroll-landry.workers.dev"

/** How long the tool waits for the workflow run, and how often it looks. */
export const DEPLOY_POLL_SECONDS = 30
export const DEPLOY_MAX_POLLS = 60

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined

const asArray = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

/** Why `ref` can't be deployed, or undefined: only `main` and the factory's own branches. */
export const refProblem = (ref: string): string | undefined => {
  if (ref === "main") return undefined
  if (ref.startsWith(FACTORY_BRANCH_PREFIX) && ref.length > FACTORY_BRANCH_PREFIX.length && !/\s|\.\./.test(ref)) {
    return undefined
  }
  return `Only main or a ${FACTORY_BRANCH_PREFIX}* branch can be deployed, not '${ref}'.`
}

export type CiState = "success" | "pending" | "failed" | "missing"

/**
 * The {@link DEPLOY_CHECK} job's state on a commit, from
 * `GET /repos/{o}/{r}/commits/{sha}/check-runs`. The newest run wins, so a
 * re-run that passed counts.
 */
export const ciState = (rawCheckRuns: unknown): CiState => {
  const runs = asArray(asRecord(rawCheckRuns)?.check_runs)
    .map(asRecord)
    .filter((run) => run?.name === DEPLOY_CHECK)
    .sort((a, b) => String(b?.started_at ?? "").localeCompare(String(a?.started_at ?? "")))
  const latest = runs[0]
  if (latest === undefined) return "missing"
  if (latest.status !== "completed") return "pending"
  return latest.conclusion === "success" ? "success" : "failed"
}

/** The file names in a `GET /repos/{o}/{r}/compare/{base}...{head}` response. */
export const changedFiles = (rawCompare: unknown): Array<string> =>
  asArray(asRecord(rawCompare)?.files).flatMap((file) => {
    const name = asRecord(file)?.filename
    return typeof name === "string" ? [name] : []
  })

/** How many commits a compare response says `head` is ahead of `base`. */
export const commitsAhead = (rawCompare: unknown): number => {
  const ahead = asRecord(rawCompare)?.ahead_by
  return typeof ahead === "number" ? ahead : 0
}

/**
 * Files that stop a branch deploy: anything under `.github/`. The deploy runs
 * the branch's own copy of the workflow with prod's secrets, so a branch
 * that changes it doesn't deploy until it is merged.
 */
export const workflowChanges = (files: ReadonlyArray<string>): Array<string> =>
  files.filter((file) => file.startsWith(".github/"))

/** Changed files a person should look at before approving: infra, CI, the agent. */
export const sensitiveChanges = (files: ReadonlyArray<string>): Array<string> =>
  files.filter((file) => SENSITIVE_PATH.test(file))

/** The newest successful deploy's commit, from `GET …/actions/workflows/deploy.yml/runs`. */
export const lastDeployedSha = (rawRuns: unknown): string | undefined => {
  const run = asArray(asRecord(rawRuns)?.workflow_runs)
    .map(asRecord)
    .find((candidate) => candidate?.conclusion === "success")
  return typeof run?.head_sha === "string" ? run.head_sha : undefined
}

export type RunRef = { readonly id: number; readonly url: string }

/**
 * The workflow run a dispatch started, from the workflow's runs: the newest
 * `workflow_dispatch` run on `sha` created at or after `sinceMs` (less a minute
 * of clock skew). Undefined until GitHub lists it.
 */
export const findDispatchedRun = (rawRuns: unknown, sha: string, sinceMs: number): RunRef | undefined => {
  for (const raw of asArray(asRecord(rawRuns)?.workflow_runs)) {
    const run = asRecord(raw)
    const created = typeof run?.created_at === "string" ? Date.parse(run.created_at) : Number.NaN
    if (
      run?.event === "workflow_dispatch" &&
      run.head_sha === sha &&
      Number.isFinite(created) &&
      created >= sinceMs - 60_000 &&
      typeof run.id === "number" &&
      typeof run.html_url === "string"
    ) {
      return { id: run.id, url: run.html_url }
    }
  }
  return undefined
}

export type RunState =
  | { readonly done: false }
  | { readonly done: true; readonly conclusion: string; readonly url: string }

/** Whether a run from `GET /repos/{o}/{r}/actions/runs/{id}` has finished, and how. */
export const runState = (rawRun: unknown): RunState => {
  const run = asRecord(rawRun)
  if (run?.status !== "completed") return { done: false }
  return {
    done: true,
    conclusion: typeof run.conclusion === "string" ? run.conclusion : "unknown",
    url: typeof run.html_url === "string" ? run.html_url : "",
  }
}

/** What a person approves. */
export type DeployTarget = {
  readonly ref: string
  readonly sha: string
  /** The last successful deploy's commit, if there was one. */
  readonly deployedSha: string | undefined
  /** Commits from the last deploy to `sha`; undefined when unknown. */
  readonly commits: number | undefined
  readonly sensitive: ReadonlyArray<string>
}

export const approvalPrompt = (target: DeployTarget): string => {
  const lines = [`Deploy \`${target.ref}\` at ${target.sha.slice(0, 7)} to production (stage \`prod\`)?`, ""]
  lines.push(
    target.deployedSha === undefined
      ? "- No earlier deploy from the workflow to compare with."
      : target.deployedSha === target.sha
        ? `- This commit is already deployed (${target.deployedSha.slice(0, 7)}); this redeploys it.`
        : `- ${target.commits ?? "Some"} commit(s) since the last deploy (${target.deployedSha.slice(0, 7)}).`,
  )
  lines.push(`- CI \`${DEPLOY_CHECK}\` is green on this commit.`)
  if (target.sensitive.length > 0) {
    lines.push(`- Changes infra, CI or the agent: ${target.sensitive.map((file) => `\`${file}\``).join(", ")}.`)
  }
  if (target.ref !== "main") {
    lines.push("- This is a branch, not main: the next deploy of main replaces it.")
  }
  lines.push("", `It runs ${DEPLOY_WORKFLOW} in GitHub Actions, then checks ${APP_URL} and the agent's MCP read.`)
  return lines.join("\n")
}
