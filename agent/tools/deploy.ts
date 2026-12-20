import { defineWorkflowTool } from "eve/tools"
import { FatalError, sleep } from "eve/workflow"
import { z } from "zod"
import {
  APP_URL,
  approvalPrompt,
  changedFiles,
  ciState,
  commitsAhead,
  DEPLOY_CHECK,
  DEPLOY_MAX_POLLS,
  DEPLOY_POLL_SECONDS,
  DEPLOY_WORKFLOW,
  type DeployTarget,
  findDispatchedRun,
  lastDeployedSha,
  refProblem,
  type RunRef,
  runState,
  sensitiveChanges,
  workflowChanges,
} from "../lib/deploy"
import { FACTORY_REPOSITORY } from "../lib/sweeps"

// The deploy station. It deploys a commit to production by dispatching
// .github/workflows/deploy.yml as the GitHub App, after a person approves the
// exact commit. The workflow holds the Cloudflare token and the app's secrets,
// so nothing here or in the sandbox ever sees them. The approval policy
// (agent/lib/approval.ts) refuses this tool on unattended runs, and bash can't
// deploy at all. The decisions are in agent/lib/deploy.ts.

const repoPath = `/repos/${FACTORY_REPOSITORY.owner}/${FACTORY_REPOSITORY.name}`
const workflowPath = `${repoPath}/actions/workflows/${DEPLOY_WORKFLOW}`

type Refused = { readonly deployed: false; readonly reason: string }

export default defineWorkflowTool({
  description:
    "Deploy Climb Log to production: main, or a factory/* branch to try it before merging. Use it only when a person asks for a deploy. It checks that CI is green on the commit, asks the person to approve that exact commit, runs the deploy workflow in GitHub Actions and waits for it (up to 30 minutes). Returns whether it deployed, the workflow run's URL and the app's URL.",
  inputSchema: z.object({
    ref: z.string().default("main").describe("The branch to deploy: `main` (the default) or a `factory/*` branch."),
  }),
  async *execute({ ref }, ctx) {
    "use workflow"
    yield { stage: "checking", ref }
    const resolved = await resolveTarget(ref)
    if (!resolved.ok) return { deployed: false, reason: resolved.reason } satisfies Refused
    const target = resolved.target

    yield { stage: "awaiting approval", ref, sha: target.sha }
    const answer = await ctx.ask({
      prompt: approvalPrompt(target),
      display: "confirmation",
      options: [
        { id: "deploy", label: "Deploy", style: "primary" },
        { id: "cancel", label: "Cancel" },
      ],
    })
    if (answer.status !== "answered" || answer.optionId !== "deploy") {
      const reason =
        answer.status === "unavailable" ? "Nobody can approve a deploy in this session." : "The person didn't approve the deploy."
      return { deployed: false, reason } satisfies Refused
    }

    yield { stage: "dispatching", ref, sha: target.sha }
    const since = await dispatch(ref)

    let run: RunRef | undefined
    for (let poll = 0; poll < DEPLOY_MAX_POLLS; poll++) {
      await sleep(`${DEPLOY_POLL_SECONDS}s`)
      run ??= await findRun(target.sha, since)
      if (run === undefined) continue
      yield { stage: "deploying", runUrl: run.url }
      const state = await readRun(run.id)
      if (state.done) {
        return {
          deployed: state.conclusion === "success",
          conclusion: state.conclusion,
          ref,
          sha: target.sha,
          runUrl: state.url || run.url,
          appUrl: APP_URL,
        }
      }
    }
    return {
      deployed: false,
      reason: `The deploy workflow hadn't finished after ${(DEPLOY_MAX_POLLS * DEPLOY_POLL_SECONDS) / 60} minutes. Check it in GitHub Actions.`,
      ref,
      sha: target.sha,
      runUrl: run?.url,
    }
  },
})

const installationId = (): number => {
  const id = Number(process.env.GITHUB_APP_INSTALLATION_ID)
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new FatalError("GITHUB_APP_INSTALLATION_ID is not set, so the factory can't start the deploy workflow.")
  }
  return id
}

// Loaded inside the steps: the GitHub client uses Node.js APIs, which the
// workflow body's bundle can't import.
const github = async () => (await import("eve/channels/github")).callGitHubApi

const get = async (path: string): Promise<unknown> =>
  (await (await github())<unknown>({ installationId: installationId(), method: "GET", path })).body

/** The commit to deploy, and whether it may be deployed. */
async function resolveTarget(ref: string): Promise<{ ok: true; target: DeployTarget } | { ok: false; reason: string }> {
  "use step"
  const problem = refProblem(ref)
  if (problem !== undefined) return { ok: false, reason: problem }

  // `ref` passed refProblem, so it is safe in a path as is (GitHub takes the
  // slash in `factory/…` unescaped). A missing branch is a 404, which throws.
  const branch = (await get(`${repoPath}/branches/${ref}`).catch((error: unknown) => {
    if ((error as { status?: unknown } | null)?.status === 404) return null
    throw error
  })) as { commit?: { sha?: unknown } } | null
  const sha = branch?.commit?.sha
  if (typeof sha !== "string") return { ok: false, reason: `Branch '${ref}' doesn't exist.` }

  const ci = ciState(await get(`${repoPath}/commits/${sha}/check-runs?check_name=${DEPLOY_CHECK}&per_page=20`))
  if (ci !== "success") {
    const why = { pending: "is still running", failed: "failed", missing: "hasn't run" }[ci]
    return { ok: false, reason: `CI \`${DEPLOY_CHECK}\` ${why} on ${ref} at ${sha.slice(0, 7)}. Deploy once it is green.` }
  }

  if (ref !== "main") {
    const blocked = workflowChanges(changedFiles(await get(`${repoPath}/compare/main...${sha}`)))
    if (blocked.length > 0) {
      return {
        ok: false,
        reason: `${ref} changes ${blocked.join(", ")}. A branch that changes .github/ can't deploy, because the deploy would run its own workflow with production secrets. Merge it first.`,
      }
    }
  }

  const deployedSha = lastDeployedSha(await get(`${workflowPath}/runs?status=success&per_page=1`))
  let commits: number | undefined
  let sensitive: Array<string> = []
  if (deployedSha !== undefined && deployedSha !== sha) {
    try {
      const compare = await get(`${repoPath}/compare/${deployedSha}...${sha}`)
      commits = commitsAhead(compare)
      sensitive = sensitiveChanges(changedFiles(compare))
    } catch {
      // The last deployed commit can be gone (a deleted branch). Approve without the diff.
    }
  }
  return { ok: true, target: { ref, sha, deployedSha, commits, sensitive } }
}

/** Start the deploy workflow on `ref`. Returns when it was dispatched (ms). Never retried: a retry could deploy twice. */
async function dispatch(ref: string): Promise<number> {
  "use step"
  const since = Date.now()
  try {
    const callGitHubApi = await github()
    await callGitHubApi({ installationId: installationId(), method: "POST", path: `${workflowPath}/dispatches`, body: { ref } })
  } catch (error) {
    throw new FatalError(
      `Couldn't start ${DEPLOY_WORKFLOW}: ${error instanceof Error ? error.message : String(error)}. The GitHub App needs the Actions (read and write) permission.`,
    )
  }
  return since
}

async function findRun(sha: string, since: number): Promise<RunRef | undefined> {
  "use step"
  return findDispatchedRun(await get(`${workflowPath}/runs?event=workflow_dispatch&head_sha=${sha}&per_page=10`), sha, since)
}

async function readRun(id: number) {
  "use step"
  return runState(await get(`${repoPath}/actions/runs/${id}`))
}
