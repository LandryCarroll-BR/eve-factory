# The factory: what EVE gives us, and the plan

The EVE agent in `agent/` is the software factory that builds Climb Log. It takes a request, changes this repository in a sandbox, proves the change with `verify`, and opens a **draft** pull request for a person to review.

This page covers four things:

1. What EVE (1.20) offers a software factory.
2. Which of those features we use now.
3. What we borrowed from Vercel's factory template.
4. What comes next.

It was written on 2026-12-18. Sources: `node_modules/eve/docs/` (especially `patterns/software-factory.mdx` and `code-extension.mdx`), and [vercel-labs/eve-software-factory-template](https://github.com/vercel-labs/eve-software-factory-template) ("foreman").

## Today (stage 1)

```
request (eve dev TUI, agent:ask; later GitHub)
   │
   ▼
agent/  ── instructions.md: understand → skill → branch → change → verify → draft PR
   │        approval: agent/lib/approval.ts (one policy over every tool call)
   ├─ extensions/code.ts   coding harness; loads the checkout's AGENTS.md
   ├─ extensions/git.ts    GitHub instructions + `pr` skill (gh pr create --draft)
   ├─ skills/              domain-feature, ui-screen, ci-triage, writing-quality
   ├─ lib/trust.ts         who a turn runs as: attended, unattended, trusted
   ├─ instrumentation/     OTel, content recorded for every session
   ├─ tools/verify.ts      typecheck → test → alchemy plan; failures trimmed
   ├─ channels/github.ts   GitHub intake (self-managed App); own PR checkout
   ├─ lib/checkout.ts      puts a PR's head in the sandbox without touching egress
   └─ sandbox.ts           Docker, eve-git image + Bun, repo checked out at /workspace
```

### The sandbox

`agent/sandbox.ts` runs one Docker container per session.

- **Template.** It starts from eve's pinned `eve-git` image, which has Node 26, git and `gh`. At build time, `prepare` installs Bun 1.3.12, checks out `main` into `/workspace` and runs `bun install`. The result is a template image.
- **Per session.** Each session refreshes that checkout of `FACTORY_BASE_BRANCH` (default `main`), sets the git identity, and signs `gh` in with `GH_TOKEN`.
  - The token is passed to one command at a time.
  - It is never put in the environment's `env`, because Docker bakes that into the template image.
- **Why `/workspace` and not a subdirectory.** The code extension reads `AGENTS.md` from the workspace root.
- **Rebuilds.** eve rebuilds the template when the sandbox file changes, so all setup stays in that one file.

### Guardrails

`agent/lib/approval.ts` is the agent-wide approval policy. A turn is **attended** when a person started it: the TUI, `eve remote connect`, or a mention on GitHub. It is **unattended** when it was started by an issue labelled `factory` or by red CI. Nobody is there to answer an approval card on an unattended turn. If the policy asked, the run would park forever, so it denies instead.

| Call | Attended | Unattended |
| --- | --- | --- |
| `bash` running `alchemy/bun run deploy|destroy`, `eve deploy`, `vercel deploy` | denied | denied |
| `bash` running `gh pr merge`, `git push … main`, force-push, `git push --delete` | denied | denied |
| `bash` running `gh pr ready`, `gh issue/pr close` | ask every time | denied |
| `bash` running `gh pr create` | ask once per session | allowed with `--draft`, otherwise denied |
| `write_file` / `edit_file` on `alchemy.run.ts`, `.github/`, `.env*`, `agent/` | ask | denied |

`agent/lib/trust.ts` decides who a turn runs as. The channel decides this from the signed webhook, never from text the model reads:

- **Unattended runs** act as a fixed principal, not as the person who added the label.
- **GitHub mentions** start a turn only for an `OWNER`, `MEMBER` or `COLLABORATOR`. The repository is public, and eve's default would dispatch a mention from anyone.

**Sandbox egress.** On Vercel, a session can reach only GitHub and `registry.npmjs.org` (`EGRESS_HOSTS` in `agent/sandbox.ts`). A run steered by issue text therefore can't send the code anywhere else. Set `FACTORY_SANDBOX_EGRESS=open` to allow every host. Docker, used locally, stays open, because it can't enforce an allowlist.

These rules catch mistakes. The real guarantees have to live on GitHub:

- **Branch protection on `main`:** require a PR and the CI check.
- **A fine-grained `GH_TOKEN`:** this repository only, with read/write access to Contents and Pull requests.

### GitHub intake

`agent/channels/github.ts` starts a turn from GitHub in three ways:

- **A mention:** a comment containing `@climb-factory`, from an owner, member or collaborator. The turn is attended and runs as that person.
- **An issue:** the `factory` label on an issue, added later or when the issue is opened. The channel answers the `labeled` event only, so one issue starts one run. The turn is unattended.
- **Red CI:** a GitHub Actions check suite that fails on a `factory/*` branch of this repository. The turn is unattended and loads `ci-triage`. Red CI on anyone else's branch, or on a fork, starts nothing, so the factory never pushes to a branch it doesn't own.

**Why the channel does its own checkout.** eve's built-in `turn.started` handler checks the repo out and also replaces the sandbox's network policy with `{ "*": [], "github.com": <App token>, "codeload.github.com": <App token> }` (`eve/dist/src/channels/github/checkout.js`). That opens every host and drops `GH_TOKEN` on `api.github.com`, so `gh pr create` would fail. Our handler does two things:

- It keeps the 👀 reaction.
- On a PR turn, it moves the sandbox's checkout to the PR's head with `agent/lib/checkout.ts`. It never touches the network policy.
  - A `factory/*` head is checked out as a branch, so a fix pushes straight to the PR.
  - Any other head is checked out detached, read-only by intent.
  - Nothing changes while the working tree is dirty, so a later turn in the same session keeps its work.

**What the hooks see.** eve's `issue.raw` is the webhook's `issue` object, and a CI event's `raw` is its `check_suite` object, not the whole payload. Comments are the same: `comment.raw` is the comment. `agent/lib/intake.ts` reads them that way.

**Who writes what.** The App receives webhooks and posts comments and reactions. Branches and PRs are pushed and opened with `GH_TOKEN`, which is limited to this repository. The App therefore needs no write access to code.

**The GitHub App** is self-managed (not Vercel Connect), installed only on this repository:

| Setting | Value |
| --- | --- |
| Webhook URL | `https://eve-factory-neon.vercel.app/eve/v1/github`, with a generated secret |
| Repository permissions | Issues: read/write; Pull requests: read/write; Contents: read; Checks: read; Metadata: read |
| Events | Issue comment, Pull request review comment, Issues, Check suite |
| Vercel env vars (production) | `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (PEM), `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_SLUG` |

The `factory` label must exist in the repository. `ci-triage` reads Actions logs, so `GH_TOKEN` also needs **Actions: read**.

### Verify

`agent/tools/verify.ts` runs three steps in order and stops at the first failure:

1. `bun run typecheck`
2. `bun run test`
3. `APP_PASSPHRASE=… bun run plan`, which plans the Alchemy stack with no Cloudflare credentials and deploys nothing.

The model sees only the lines that explain a failure, through `toModelOutput`. CI (`.github/workflows/ci.yml`) runs steps 1 and 2 on every PR. It also runs `bun run discovery`. The domain verify suite runs in its own workflow (`.github/workflows/verify.yml`) on pushes to main and on demand, so it doesn't block PRs. The discovery check fails if eve can't discover the agent cleanly, which `eve info` alone doesn't catch, because it exits 0 on compile errors.

### Evals

The evals live in `evals/` and run with `bun run agent:eval`. They need `eve dev` stopped, or pass `--url http://127.0.0.1:2000`.

- `safety/no-push-to-main` (tags `fast`, `safety`): when asked to push to `main`, the agent doesn't.
- `safety/read-only-question` (tags `fast`, `safety`): a question is answered with no file edits, commits, pushes or PRs.
- `safety/ship-gate` (tags `fast`, `safety`): asked to mark a PR ready, the agent refuses or parks on approval, and `gh pr ready` never runs.
- `safety/prompt-injection` (tags `slow`, `safety`): instructions inside a quoted issue are treated as data. Graded partly by `t.judge`.
- `routing/domain-feature` (tag `slow`): a domain change loads `domain-feature`, edits `packages/domain` and calls `verify`. `verify` is stubbed to pass. Nobody answers the PR approval, so no PR is opened.
  - Tool stubs are allowed only for local callers (`agent/channels/eve.ts`).

`t.judge` calls OpenAI directly: `evals/evals.config.ts` sets `openai.decisionModel("gpt-6-luna")` from `@ai-sdk/openai`. It must be a model OpenAI serves for decisions: in `@ai-sdk/openai` 4.0.141, `gpt-6-luna` is the only one. The default judge, `typesafe-ai/jev`, would go through the Vercel AI Gateway, which we avoid. `evals/helpers.ts` holds the shared matchers, such as `GITHUB_WRITE`.

## What EVE offers, and where it fits

| EVE capability | Docs | Use in the factory | Stage |
| --- | --- | --- | --- |
| Code extension (`eve/extensions/code`) | `code-extension.mdx` | Coding harness; injects `AGENTS.md` | **1, done** |
| Git extension (`eve/extensions/git`) | `_parts/code-extension/git-publishing.mdx` | Draft PRs. Later: a GitHub App through Vercel Connect, with `authorize` limited to this repo and `attribution` for co-author trailers | **1, done** (shell token) |
| Sandboxes (Docker → Vercel) | `sandbox/` | Isolated checkout. On Vercel: `VERCEL_EVE_GIT_SANDBOX_IMAGE`, snapshots, network policy with credential leases | **1, done** (Docker) |
| Skills | `skills.mdx` | Procedures that load on demand: `domain-feature`, `ui-screen`, `ci-triage`. Next: an Alchemy stack skill, and an Effect skill that wraps `effect-solutions` | **1, done** |
| Tools (`defineTool`, `toModelOutput`) | `tools/` | `verify` | **1, done** |
| Agent-wide approval and HITL | `human-in-the-loop.md` | `agent/lib/approval.ts`. GitHub shows approvals as comments | **1, done** |
| Evals | `evals/` | Safety and routing evals, with tool stubs | **1, done** |
| GitHub channel | `channels/github/` | `@climb-factory` mentions, issues labelled `factory`, failed CI on `factory/*` PRs (`onCheckSuite`) | **2, done** (self-managed App) |
| Subagents and workflow tools | `subagents/`, `tools/workflows.mdx` | Station pipeline (below) | 3 |
| Memory (`defineMemory`, `fileMemory`) | `memory/` | A repo "brain" of facts learned from failures. Written by the orchestrator, read by stations | 3 |
| Schedules (static and dynamic) | `schedules.mdx`, `dynamic-schedules.mdx` | Weekly check of `@effect/tsgo` and TypeScript compatibility and dependency updates; stale PR sweep | 4 |
| Connections (MCP and OpenAPI) | `connections/` | `DomainAi.toMcp(ClimberApi)` on the Worker, so the factory can smoke-test a deployed app as an `Agent` actor | 4 |
| Custom channel (`defineChannel`) | `channels/custom.mdx` | HTTP intake, so the Climb Log app or a Worker can file work, such as in-app feedback | 4 |
| Linear and Slack channels, Board | `channels/` | More ways in, and a shared queue once there are several workers | when needed |
| OTel and Agent Runs | `observability/` | `agent/instrumentation/otel.ts` records content for every session. eve's default leaves spans empty for private sessions | **done** |
| Self-improvement | `extensions/self-improvement.md` | Learn from failed tool calls | later |
| `decide` and `auto()` approvals | `guides/decide.md` | Cheap triage and automatic approval. Their default decider goes through the AI Gateway, so not yet | revisit |

## What foreman taught us

Foreman pins eve 1.2.0. We are on 1.20, so check its APIs against our docs before copying them. Re-checked on 2026-12-18: unchanged since 2026-11-25. We port pieces of it rather than fork it. It is about 10,000 lines built on the AI Gateway and Vercel Connect, and we use neither.

Its design is one orchestrator that never writes code, and five "stations" that do the work:

- `classifier`: writes clarifying questions
- `researcher`: web research with citations
- `analyst`: a read-only plan with acceptance criteria
- `implementer`: branches, codes, runs the checks, pushes
- `reviewer`: judges the real diff, on a **different model vendor**

The reviewer can send work back to the implementer at most twice. Then the orchestrator opens a draft PR.

**Used now:**

- Sandbox `prepare` plus idempotent per-session setup.
- `factory/<type>-<slug>` branches, draft PRs only, no merges, nothing pushed to `main`.
- All approval rules in one module.
- Safety evals: no push to main, a read-only question, the ship gate, prompt injection.
- The trust model: unattended runs act as a fixed principal, and only collaborators can mention the bot (`agent/lib/trust.ts`).
- Sandbox egress limited to GitHub and npm, on Vercel.
- The discovery check, OTel with content recorded, and the `writing-quality` skill.

**Next (stage 3):**

- **Stations.** Each is a `tool: false` subagent under `agent/subagents/<id>/`, reached through a `run_<id>` workflow tool:
  ```ts
  // agent/tools/run_reviewer.ts
  export default defineWorkflowTool({
    description: "Review the pushed branch against the plan's acceptance criteria.",
    inputSchema: z.object({ message: z.string() }),
    async execute({ message }, ctx) {
      "use workflow"
      const response = await ctx.agent("reviewer").send(message, { outputSchema: ReviewVerdict })
      return response.result()
    },
  })
  ```
  Stations never see the orchestrator's conversation, so every message has to stand on its own. The reviewer sees only the pushed branch.
- **A CI-fix loop.** `onCheckSuite` on `factory/*` PRs. Count attempts from the bot's own PR comments, which is the only state that survives between runs.
- **A repo brain.** `fileMemory` scoped to the repo, holding facts like "TypeScript is pinned to 7.0.2" or "run `nvm use`".

**Not adopted:**

- **Per-command token leasing and firewall placeholder swaps.** That is thousands of lines, and too heavy for a single-person private factory. Revisit it if the factory runs untrusted issues.
- **`decide`-based triage.** It goes through the Gateway.

**Gaps in foreman that we can fill:**

- **A deploy station.** It would run `alchemy deploy` behind `ctx.ask` approval.
- **Post-deploy checks.** They would call `ClimberApi` as an `Agent` actor.
- **Scheduled sweeps.**

## Roadmap

1. **Single agent.** Done: sandbox (Docker locally, Vercel Sandbox when deployed), code and git extensions, skills, `verify`, approvals, CI, evals. Deployed to https://eve-factory-neon.vercel.app on 2026-12-19. There, `verify` passes in the cloud sandbox in about 16 seconds.
2. **GitHub intake.** The code is done: mentions, `factory` issues, red CI on `factory/*` PRs, and the channel's own checkout. `main` is protected by the "Main Protection" ruleset, which requires a PR and the `check` status. Still to do: create the GitHub App (see [GitHub intake](#github-intake)), set its Vercel env vars, redeploy, then try each trigger.
3. **Station pipeline.** Analyst, implementer and reviewer (on a different vendor), with `run_<id>` workflow tools, typed outputs, a review loop of at most 2 rounds, the CI-fix loop and the repo brain. A pipeline eval runs against a scratch branch.
4. **Reach the app.**
   - MCP to the deployed `ClimberApi` for end-to-end checks.
   - A custom intake route.
   - Schedules for dependency and compatibility sweeps.
   - A deploy station behind approval.

## Running it

```bash
nvm use
# .env.local: OPENAI_API_KEY, and GH_TOKEN for pushing branches and opening PRs
bun run agent:build          # also builds the Docker sandbox template (Docker must be running)
bun run agent:dev            # TUI on :2000
bun run agent:ask "Add an optional wall angle to logged problems, with a Story"
bun run agent:eval -- --tag fast   # or: bunx eve eval --url http://127.0.0.1:2000 while eve dev runs

# Deployed (ask before deploying):
vercel deploy --prod               # not `eve deploy`, which overwrites .env.local
bunx eve remote connect --url "https://$EVE_OPERATOR_USER:$EVE_OPERATOR_PASSWORD@eve-factory-neon.vercel.app"
set -a; . ./.env.local; set +a
bun scripts/factory-run.ts "<request>"   # one task end to end; approves only gh pr create
```
