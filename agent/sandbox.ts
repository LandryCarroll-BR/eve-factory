import { DefaultSandbox, defineSandbox, type SandboxSession } from "eve/sandbox"
import { DEFAULT_EVE_GIT_SANDBOX_IMAGE } from "eve/sandbox/docker"
import { installCodeTooling } from "eve/extensions/code/sandbox"

// The factory works on a checkout of this repository. It is checked out into
// the workspace root (/workspace) itself, so the code extension finds AGENTS.md
// there and loads it as project instructions.
const REPO_URL = "https://github.com/LandryCarroll-BR/eve-factory.git"
const BUN_VERSION = "1.3.12"

const run = async (
  sandbox: Pick<SandboxSession, "run">,
  command: string,
  env?: Record<string, string>,
) => {
  const result = await sandbox.run({ command, ...(env ? { env } : {}) })
  if (result.exitCode !== 0) {
    throw new Error(`Sandbox setup failed: ${command}\n${result.stderr || result.stdout}`)
  }
  return result.stdout
}

// One sandbox per session: a Docker container from eve's pinned git image (eve's
// default image plus `gh`) locally, a Vercel Sandbox from eve's base image when
// built on Vercel (the git image isn't published to Vercel's registry, so
// `installCodeTooling` adds `gh` there; it finds the one in the Docker image).
// eve picks the provider at build time. eve rebuilds the template when this file
// changes, so keep setup here rather than in an imported helper.
export const environment = DefaultSandbox.environment({
  docker: { image: DEFAULT_EVE_GIT_SANDBOX_IMAGE },
  vercel: { resources: { vcpus: 4 } },
  prepare: async (sandbox) => {
    await installCodeTooling(sandbox)
    await run(
      sandbox,
      `command -v bun >/dev/null || (curl -fsSL https://bun.sh/install | sudo BUN_INSTALL=/usr/local bash -s "bun-v${BUN_VERSION}")`,
    )
    // /workspace may already hold eve's files, so init in place instead of cloning.
    await run(
      sandbox,
      [
        "git init -q -b main .",
        `(git remote get-url origin >/dev/null 2>&1 || git remote add origin ${REPO_URL})`,
        "git fetch -q origin",
        "git checkout -q -f -B main origin/main",
        "printf '.eve/\\n.eve-code/\\nskills/\\n' >> .git/info/exclude",
        "bun install",
      ].join(" && "),
    )
  },
})

// Per session: refresh the checkout of the base branch, install, and sign `gh`
// in. Safe to repeat. `GH_TOKEN` is a fine-grained token for this repository
// only (contents + pull requests). It is passed per command and kept out of
// `environment.env`, which would bake it into the template image.
export default defineSandbox(async () => {
  const sandbox = await environment.open()
  const base = process.env.FACTORY_BASE_BRANCH ?? "main"
  await run(
    sandbox,
    [
      'git config user.name "climb-factory"',
      'git config user.email "climb-factory@users.noreply.github.com"',
      "git fetch -q origin",
      `git checkout -q -B "${base}" "origin/${base}"`,
      "bun install",
    ].join(" && "),
  )
  const token = process.env.GH_TOKEN
  if (token) {
    await run(
      sandbox,
      'printf %s "$FACTORY_GH_TOKEN" | gh auth login --with-token && gh auth setup-git',
      { FACTORY_GH_TOKEN: token },
    )
  }
  return sandbox
})
