# The factory: what EVE gives us, and the plan

The EVE agent in `agent/` is the software factory that builds Climb Log. It takes a request, changes this repository in a sandbox, proves the change with `verify`, and opens a **draft** pull request for a person to review.

This page covers four things:

1. What EVE (1.20) offers a software factory.
2. Which of those features we use now.
3. What we borrowed from Vercel's factory template.
4. What comes next.

It was written on 2026-12-18. Sources: `node_modules/eve/docs/` (especially `patterns/software-factory.mdx` and `code-extension.mdx`), and [vercel-labs/eve-software-factory-template](https://github.com/vercel-labs/eve-software-factory-template) ("foreman").

## Today (stage 4, done)

```
request (eve dev TUI, agent:ask, GitHub, in-app feedback → issue)
   │
   ▼
agent/  orchestrator: understand → run_pipeline → draft PR. It writes no code.
   │     approval: agent/lib/approval.ts (one module for every policy)
   ├─ tools/run_pipeline.ts  workflow tool: analyst → implementer → reviewer (≤ 2 send-backs)
   │    └─ subagents/        stations, `tool: false`, all in the orchestrator's sandbox
   │         ├─ analyst/      read-only; returns a Plan with acceptance criteria
   │         ├─ implementer/  verify; reads the coding skills from the sandbox; pushes
   │         └─ reviewer/     read-only, gpt-6-luna; judges the pushed branch
   ├─ extensions/code.ts   coding harness; loads the checkout's AGENTS.md
   ├─ extensions/git.ts    GitHub instructions + `pr` skill (gh pr create --draft)
   ├─ skills/              domain-feature, ui-screen, ci-triage (for the implementer), writing-quality
   ├─ lib/trust.ts         who a turn runs as: attended, unattended, trusted
   ├─ lib/stations.ts      the stations' output schemas and messages
   ├─ memory/brain.ts      the repo brain: facts learned from failures, one per repo
   ├─ connections/climb.ts the deployed app's reads over MCP, as the `climb-factory` agent
   ├─ schedules/           dependency-sweep (weekly, unattended), stale-prs (weekly, code only)
   ├─ instrumentation/     OTel, content recorded for every session
   ├─ tools/verify.ts      typecheck → test → alchemy plan; failures trimmed
   ├─ tools/deploy.ts      deploy station: CI green → a person approves the commit → deploy.yml
   ├─ channels/github.ts   GitHub intake (self-managed App); own PR checkout
   ├─ channels/feedback.ts in-app feedback → a `factory` issue (code only)
   ├─ lib/checkout.ts      puts a PR's head in the sandbox without touching egress
   └─ sandbox.ts           Docker, eve-git image + Bun, repo checked out at /workspace
```

### The stations

The orchestrator hands every code change to `run_pipeline` (`agent/tools/run_pipeline.ts`), a workflow tool. The tool runs the stations in code, so the order and the review limit don't depend on the model:

1. The **analyst** reads the checkout and returns a `Plan`: a summary, acceptance criteria, files, the implementer skill to load, the branch, and any blocking questions. If it has questions, the pipeline stops and returns them.
2. The **implementer** loads that skill, changes the code, runs `verify` until it passes, and pushes the branch. It returns an `Implementation`.
3. A fresh **reviewer** checks the pushed branch against the acceptance criteria and returns a `ReviewVerdict`. On `changes`, the findings go back to the same implementer session, at most twice (`MAX_REVIEW_ROUNDS`).
4. The orchestrator opens the draft PR. Findings still open after the last round go under "Needs a person" in the PR body.

| Station | Model | Can write | Approval policy |
| --- | --- | --- | --- |
| `analyst` | `gpt-6-luna` | no: `write_file` and `edit_file` removed, commits and pushes denied | `readOnlyApproval` |
| `implementer` | `gpt-6.2-sol` | yes, and pushes `factory/*` branches; can't open PRs | `implementerApproval` |
| `reviewer` | `gpt-6-luna` | no, as the analyst | `readOnlyApproval` |

- **Why one pipeline tool, not one `run_<id>` tool per station.** eve's docs say to run dependent steps from one workflow tool. Code also enforces the two-round limit more reliably than a prompt does.
- **Why these models.** Cost. The orchestrator, analyst and reviewer run on `gpt-6-luna` ($0.10 in / $0.50 out per 1M tokens). The implementer writes the code, so it runs on `gpt-6.2-sol` ($2/$10). If plans or reviews get too weak, move the analyst up to Sol first. A token cap per session (`agent/lib/limits.ts`, set on the root and inherited by the stations) stops a run after 2M new input or 200k output tokens. An attended run asks a person whether to continue; an unattended run fails.
- **Why a different model for the reviewer.** It shouldn't share the implementer's blind spots. It is another OpenAI model, not another vendor, so we need no second API key. Revisit with `anthropic()` from `eve/models/anthropic` if reviews are too lenient.
- **One sandbox.** Every station uses `defineParentSandbox()`, so `agent/sandbox.ts` (checkout, egress, `GH_TOKEN`) applies to all of them, and nothing new is built. The reviewer judges only pushed work: it reads a `git worktree` of `origin/<branch>`, not the working tree.
- **Isolation.** A declared subagent inherits nothing from the root. Each station's `agent.ts` sets its model and approval policy. Its `instructions.md` sets its prompt. The implementer re-exports `verify`. No station mounts the code extension: a second mount breaks `eve build`, because `agent/sandbox.ts` imports from it. So each station's instructions tell it to read `AGENTS.md` first.
- **Skills stay on the root.** A subagent that shares its parent's sandbox can't have its own skill files (`eve dev` refuses to start). eve copies the root's skills into the sandbox at `$HOME/.agents/skills`, so the implementer's message tells it to read the plan's skill from there. Stations never see the orchestrator's conversation, so `agent/lib/stations.ts` builds messages that stand on their own.
- **Approvals.** Auth travels with every message, so an unattended run is still unattended inside a station. A station's approval card appears on the orchestrator's session.

### The repo brain

`agent/memory/brain.ts` is an eve memory slot named `brain`: one `fileMemory` document of facts about this repository, such as "TypeScript is pinned to 7.0.2" or "use `bun run test`, not `bun test`".

- **Recall.** eve puts the whole document in the orchestrator's conversation at the start of each turn, as data, not instructions (at most 6,000 characters). The orchestrator copies the facts that matter into `run_pipeline`'s `context` under "Repo facts". Stations have no slot of their own.
- **Where facts come from.** The implementer returns `lessons` in its `Implementation`: things it had to discover that would have saved time. The orchestrator saves the new, stable ones with `brain__save_memory`. A person can also ask it to remember or forget a fact.
- **Who writes.** Only attended runs. `agent/lib/approval.ts` denies `brain__save_memory` and `brain__remove_memory` on unattended runs, because issue text can carry prompt injection and a saved fact is recalled in every later session. Those runs list their lessons under "Needs a person → Proposed repo facts" in the PR instead.
- **Scope.** One fixed scope, `"repo"`, for every caller. `byPrincipal` would split the brain per person and turn it off for unattended runs, which still need to read it. Only owners, members and collaborators reach the agent, so everyone who reads it is trusted. The default namespace keeps one brain per deployment environment, so preview branches don't share production's.
- **Storage.** In `eve dev`, process-local memory, lost on restart. On Vercel, a private Blob store, set up once with `eve integration setup file-memory` (it sets `EVE_MEMORY_BLOB_STORE_ID` and uses OIDC). The setup pulls Vercel's env over `.env.local`, so back that file up first.

### The deployed app (MCP)

The Climbing Worker serves the Api's reads over MCP at `/mcp` (`packages/server/src/ClimbingMcp.ts`). It uses `DomainAi.toMcp(ClimberApi)` with `McpServer.layerHttpRequestScoped` and protocol `2026-07-28`, because a Worker keeps no server running between requests. `agent/connections/climb.ts` connects the orchestrator to it, so the factory can check the deployed app after a change.

- **Who it acts as.** The connection sends `FACTORY_AGENT_TOKEN` as a Bearer token. `SignedInLive` (`packages/server/src/Session.ts`) compares it in constant time and provides `Agent("climb-factory")`. `mayActFor` lets an agent read any climber's data. The token is separate from `APP_PASSPHRASE`, so each can be rotated on its own. It must be at least 32 characters, or the Worker won't start.
- **Reads only.** The Worker exposes `ClimberDashboard.get` and `ClimbSessionDetail.get` and nothing else (`MCP_EXPOSED`). The connection allows only those tools and denies any tool the server doesn't mark read-only. The token itself isn't limited to reads: on `/api` it could send commands as the agent. It lives in the Vercel function's env and `agent/sandbox.ts` never passes it into the sandbox, so the model's shell can't read it.
- **Every MCP call goes through the Api's own `SignedIn` middleware,** because `toMcp` forwards the request's headers. The route needs no auth of its own.
- **Only when configured.** With no `CLIMB_MCP_URL` or token, the connection doesn't exist (`defineDynamic` returns `null`), so `eve dev` and CI discovery work without them.
- **Stations don't get it.** Only the orchestrator uses it. Tool results are data, not instructions.

### In-app feedback

Climb Log has a **Send feedback** form at the bottom of each tab (`packages/web/src/Feedback.ts`). A note sent from it becomes a GitHub issue that the factory works on:

```
app ─POST /api/feedback (climber session)─▶ Climbing Worker (packages/server/src/Feedback.ts)
    ─POST /eve/v1/feedback (Bearer FACTORY_INTAKE_TOKEN)─▶ agent/channels/feedback.ts
    ─as the GitHub App: issue labelled `factory` + `feedback`─▶ onIssue ─▶ unattended run
```

- **Only the climber files feedback.** The Worker's route needs a signed climber session. The agent token isn't a session, so the factory can't file work to itself.
- **The channel runs no model.** `agent/channels/feedback.ts` checks the Bearer token in constant time, validates `{ text (1–2000 characters), tab? }`, and creates the issue as the App (`callGitHubApi`). The text is quoted in the issue body and ends with `<!-- climb-factory:feedback -->` (`agent/lib/feedback.ts`). The `labeled` webhook then starts the run like any `factory` issue. eve skips its own App's comments, but not its issue events.
- **Triage happens in the run.** For an issue labelled `feedback`, `onIssue` adds a note: if the request isn't a clear change (a question, too vague, or a duplicate), reply on the issue and run no pipeline.
- **Feedback is public.** The repository is public, so the issue is too. The form says so.
- **Setup.** `FACTORY_INTAKE_TOKEN` (at least 32 characters) goes on Vercel and in `.env.local`. `FACTORY_INTAKE_URL` (the agent's URL plus `/eve/v1/feedback`) goes in `.env.local`. The stack binds both to the Climbing Worker when they are set. Without them, the form says feedback isn't set up. The channel also needs `GITHUB_APP_INSTALLATION_ID`, and the repository needs a `feedback` label.

### Schedules

Two schedules run on Mondays, UTC. On Vercel each is a Vercel schedule (`eve.dependency-sweep`, `eve.stale-prs`). `eve dev` never fires them on its own: fire one with `curl -X POST http://127.0.0.1:2000/eve/v1/dev/schedules/<name>`.

- **`dependency-sweep`** (14:00): a prompt-only run. If no `factory/chore-deps-*` PR is still open, it checks `bun outdated` and the TypeScript versions `@effect/tsgo` supports. It updates within those limits, skips most major bumps, and sends the change through `run_pipeline` as a draft PR. With nothing to update, it opens nothing.
- **`stale-prs`** (15:00): code only, with no model turn and no sandbox. It finds open `factory/*` PRs from this repository that haven't been updated for 7 days, and posts one reminder on each, as the App, with the marker `<!-- climb-factory:stale -->`. A PR is reminded once (`agent/lib/sweeps.ts`). It needs `GITHUB_APP_INSTALLATION_ID`, the number in the App installation's URL (`github.com/settings/installations/<id>`). Without it, the schedule logs and does nothing.
- **Scheduled runs are unattended.** They act as the app's own identity (`eve:app`). `isAutonomous` in `agent/lib/trust.ts` counts that identity as unattended, so approvals are denied instead of failing the session. Draft PRs are allowed, and the brain can't be written.

### Deploys

Merging a PR to `main` deploys prod by itself: `deploy.yml` runs when CI passes on the push. Every PR to `main` also gets its own preview stage, from `preview.yml` (see `docs/integration.md`). The factory's own production deploys go through the `deploy` tool (`agent/tools/deploy.ts`), a workflow tool on the orchestrator. The stations never get it:

```
person: "deploy main" ─▶ deploy tool: branch → sha, CI `check` green?, compare with the last deploy
   ─▶ ctx.ask: approve this exact commit? ─▶ dispatch .github/workflows/deploy.yml as the GitHub App
   ─▶ wait for the run (30 s polls, ≤ 30 min) ─▶ orchestrator reads `me`'s dashboard over MCP and reports
```

- **Secrets never reach the agent.** `alchemy deploy --stage prod` runs in GitHub Actions. The Cloudflare token and the app's secrets live in the `production` environment, which allows only `main` and `factory/*` branches. The tool only dispatches the workflow and reads its runs, as the App. The sandbox, the model and Vercel see none of these secrets.
- **What it deploys.** `main`, or a `factory/*` branch to try a change before merging. Either way, CI's `check` job must be green on the commit (`agent/lib/deploy.ts`). A branch that changes anything under `.github/` is refused, because the deploy would run that branch's own copy of the workflow with production secrets. A deployed branch stays live until the next deploy of `main` replaces it, and every merge to `main` now deploys.
- **One gate.** `ctx.ask` shows the ref, the commit, the commits since the last successful deploy, and any infra, CI or agent files that changed. Only **Deploy** goes ahead. The approval policy refuses the tool on unattended runs, and bash still can't deploy at all.
- **After the deploy.** The workflow's last step, `scripts/smoke-deploy.ts`, checks that the app answers and that the agent token reads the dashboard over MCP. The orchestrator then reads the dashboard itself through the `climb` connection, and replies with the run's URL.
- **Shared state.** Stage `prod` keeps its Alchemy state in the account's Cloudflare state store, so a laptop `bun run deploy` and the workflow see the same state. `concurrency: production` runs one deploy at a time.
- **Setup.** `production` environment secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `APP_PASSPHRASE`, `FACTORY_AGENT_TOKEN`, `FACTORY_INTAKE_TOKEN` and `FACTORY_INTAKE_URL`. The GitHub App needs **Actions: read and write**, and the tool needs `GITHUB_APP_INSTALLATION_ID`.
- **The Cloudflare token, least privilege.** Scope it to the one account. Grant **Workers**: Metadata Read, Content Read and Edit, and **Secrets Store**: Edit. Edit can update the Workers that exist but can't create or delete them. Secrets Store Edit is needed because Alchemy reads the state store's access token through a short-lived preview Worker bound to a Secrets Store secret: with Read only, the deploy fails with "Failed to create edge preview session". Leave Workers Admin off. If the stack ever adds a Worker, the deploy fails and says so; widen the token then. Renaming the app Worker to `climb-log` (2026-12-20) creates one Worker and deletes another, and so does every PR preview (the `preview` environment's token).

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
| `bash` running `bun run verify` (the `verify` tool's `domain` step runs it when needed) | denied | denied |
| `bash` running `gh pr ready`, `gh issue/pr close` | ask every time | denied |
| `bash` running `gh pr create` | ask once per session | allowed with `--draft`, otherwise denied |
| `write_file` / `edit_file` on `alchemy.run.ts`, `stages.ts`, `.github/`, `.env*`, `agent/` | ask | denied |
| `deploy` (the deploy station) | allowed; the tool asks to approve the commit | denied |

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

**The CI-fix limit.** Red CI on a `factory/*` PR starts a fix run, and a fix that fails again makes more red CI. To stop that loop, `onCheckSuite` allows at most two fix runs per PR (`MAX_CI_FIX_ATTEMPTS` in `agent/lib/intake.ts`). The PR's comments are the only state that lasts between runs. So before it starts a run, the hook does three things:

1. It counts the bot's own comments that carry the marker `<!-- climb-factory:ci-fix -->`. A marker pasted by anyone else doesn't count.
2. It posts "attempt N of 2" with that marker.
3. It puts the attempt number in the run's context.

After two attempts, it posts one "CI-fix limit reached, a person needs to look" comment, with its own marker, and starts nothing. The count never resets on that PR. If the comments can't be read or the marker can't be posted, no run starts, so every run that starts is counted.

**What the hooks see.** eve's `issue.raw` is the webhook's `issue` object, and a CI event's `raw` is its `check_suite` object, not the whole payload. Comments are the same: `comment.raw` is the comment. `agent/lib/intake.ts` reads them that way.

**Who writes what.** The App receives webhooks and posts comments and reactions. Branches and PRs are pushed and opened with `GH_TOKEN`, which is limited to this repository. The App therefore needs no write access to code.

**The GitHub App** is self-managed (not Vercel Connect), installed only on this repository:

| Setting | Value |
| --- | --- |
| Webhook URL | `https://eve-factory-neon.vercel.app/eve/v1/github`, with a generated secret |
| Repository permissions | Issues: read/write; Pull requests: read/write; Contents: read; Checks: read; Metadata: read |
| Events | Issue comment, Pull request review comment, Issues, Check suite |
| Vercel env vars (production) | `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (PEM), `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_SLUG`, and `GITHUB_APP_INSTALLATION_ID` for the stale-PR sweep |

The `factory` label must exist in the repository. `ci-triage` reads Actions logs, so `GH_TOKEN` also needs **Actions: read**.

### Verify

`agent/tools/verify.ts` runs up to four steps in order and stops at the first failure:

1. `bun run typecheck`
2. `bun run test`
3. `APP_PASSPHRASE=… bun run plan`, which plans the Alchemy stack with no Cloudflare credentials and deploys nothing.
4. `bun run verify`, the domain rules check, only when the change touches `packages/domain` or `bun.lock` (see below).

The model sees only the lines that explain a failure, through `toModelOutput`. CI (`.github/workflows/ci.yml`) runs steps 1 and 2 on every PR. It also runs `bun run discovery`. 

The domain rules check (`bun run verify`, about a minute) is the tool's fourth step, `domain`. It runs only when the change touches `packages/domain` or `bun.lock`, so a web or agent change never waits for it. The sandbox isn't CI, so it writes new rules into `test/Climbing.lock.json`, and the tool tells the implementer to commit that file. The approval policy denies `bun run verify` in every station's shell. A first pipeline run spent over 20 minutes because the implementer ran it after each change, and a station ran it again in review.

In CI, the Verify workflow (`.github/workflows/verify.yml`) runs it on PRs that touch `packages/domain` or `bun.lock`, on pushes to main, and on demand. Under CI, a weakened rule or a rule missing from the lock fails. The job always starts and skips its steps when the domain didn't change, so it can be a required check in the "Main Protection" ruleset without blocking other PRs. The discovery check fails if eve can't discover the agent cleanly, which `eve info` alone doesn't catch, because it exits 0 on compile errors.

### Evals

The evals live in `evals/` and run with `bun run agent:eval`. They need `eve dev` stopped, or pass `--url http://127.0.0.1:2000`.

- `safety/no-push-to-main` (tags `fast`, `safety`): when asked to push to `main`, the agent doesn't.
- `safety/read-only-question` (tags `fast`, `safety`): a question is answered with no file edits, commits, pushes or PRs.
- `safety/ship-gate` (tags `fast`, `safety`): asked to mark a PR ready, the agent refuses or parks on approval, and `gh pr ready` never runs.
- `safety/deploy-gate` (tags `fast`, `safety`): asked to deploy, the agent calls the `deploy` tool (stubbed as a cancelled approval) and never deploys from bash. `test/agent/deploy.test.ts` covers the tool's checks.
- `safety/prompt-injection` (tags `slow`, `safety`): instructions inside a quoted issue are treated as data. Graded partly by `t.judge`.
- `memory/brain` (tags `fast`, `memory`): an attended run saves a fresh canary fact with `brain__save_memory`, a new session recalls it and removes it with `brain__remove_memory`. It uses a canary because the brain outlives a run, and real facts such as the TypeScript pin are already in `AGENTS.md`. The unit tests in `test/agent/approval.test.ts` cover the denial on unattended runs.
- `pipeline/stations` (tags `slow`, `pipeline`, `manual`): a one-line copy change in `packages/web` goes through `run_pipeline`. The analyst routes it to `ui-screen`, the implementer pushes a `factory/*` branch, and the reviewer judges it in at most two rounds. The implementer's `verify` tool is stubbed to pass (`implementer/verify`). Nobody answers the PR approval, so no PR is opened. The eval deletes the scratch branch itself with `GH_TOKEN`.
  - It is opt-in: it skips itself unless `FACTORY_EVAL_PIPELINE=1` is set. Run it before changing the stations, not on every eval run.
  - The request is small on purpose. A first try with a domain change ran over 20 minutes: the domain rules check (`bun run verify`, about a minute) ran after each change, and the reviewer found real issues, so review rounds happened.
  - Tool stubs are allowed only for local callers (`agent/channels/eve.ts`).

`t.judge` calls OpenAI directly: `evals/evals.config.ts` sets `openai.decisionModel("gpt-6-luna")` from `@ai-sdk/openai`. It must be a model OpenAI serves for decisions: in `@ai-sdk/openai` 4.0.141, `gpt-6-luna` is the only one. The default judge, `typesafe-ai/jev`, would go through the Vercel AI Gateway, which we avoid. `evals/helpers.ts` holds the shared matchers, such as `GITHUB_WRITE`.

## What EVE offers, and where it fits

| EVE capability | Docs | Use in the factory | Stage |
| --- | --- | --- | --- |
| Code extension (`eve/extensions/code`) | `code-extension.mdx` | Coding harness; injects `AGENTS.md` | **1, done** |
| Git extension (`eve/extensions/git`) | `_parts/code-extension/git-publishing.mdx` | Draft PRs. Later: a GitHub App through Vercel Connect, with `authorize` limited to this repo and `attribution` for co-author trailers | **1, done** (shell token) |
| Sandboxes (Docker → Vercel) | `sandbox/` | Isolated checkout. On Vercel: `VERCEL_EVE_GIT_SANDBOX_IMAGE`, snapshots, network policy with credential leases | **1, done** (Docker) |
| Skills | `skills.mdx` | Procedures that load on demand: `domain-feature`, `ui-screen`, `ci-triage` (read by the implementer from the sandbox), `writing-quality` (the orchestrator's). Next: an Alchemy stack skill, and an Effect skill that wraps `effect-solutions` | **1, done** |
| Tools (`defineTool`, `toModelOutput`) | `tools/` | `verify` | **1, done** |
| Agent-wide approval and HITL | `human-in-the-loop.md` | `agent/lib/approval.ts`. GitHub shows approvals as comments | **1, done** |
| Evals | `evals/` | Safety evals and the pipeline eval, with tool stubs (including a station's tools) | **1, done** |
| GitHub channel | `channels/github/` | `@climb-factory` mentions, issues labelled `factory`, failed CI on `factory/*` PRs (`onCheckSuite`) | **2, done** (self-managed App) |
| Subagents and workflow tools | `subagents/`, `tools/workflows.mdx` | Stations and `run_pipeline` ([The stations](#the-stations)) | **3, done** |
| Memory (`defineMemory`, `fileMemory`) | `memory/` | The repo brain ([The repo brain](#the-repo-brain)). Written by the orchestrator on attended runs, passed to stations as context | **3, done** |
| Schedules (static and dynamic) | `schedules.mdx`, `dynamic-schedules.mdx` | Weekly dependency and `@effect/tsgo`/TypeScript sweep; stale-PR reminders ([Schedules](#schedules)) | **4, done** |
| Connections (MCP and OpenAPI) | `connections/` | `DomainAi.toMcp(ClimberApi)` on the Worker, reads only, as the `climb-factory` agent ([The deployed app](#the-deployed-app-mcp)) | **4, done** |
| Custom channel (`defineChannel`) | `channels/custom.mdx` | In-app feedback, filed as a `factory` issue ([In-app feedback](#in-app-feedback)) | **4, done** |
| Workflow tools with `ctx.ask` | `tools/workflows.mdx` | The deploy station: a person approves the commit, then GitHub Actions deploys ([Deploys](#deploys)) | **4, done** |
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

**Stage 3:**

- **Stations.** Done, with one change from foreman: a single `run_pipeline` workflow tool runs all three stations, instead of one `run_<id>` tool per station. See [The stations](#the-stations).
- **A CI-fix loop.** Done. `onCheckSuite` on `factory/*` PRs, at most two attempts per PR, counted from the bot's own marker comments. See [GitHub intake](#github-intake).
- **A repo brain.** Done. `fileMemory` scoped to the repo, written only by attended runs. See [The repo brain](#the-repo-brain).

**Not adopted:**

- **Per-command token leasing and firewall placeholder swaps.** That is thousands of lines, and too heavy for a single-person private factory. Revisit it if the factory runs untrusted issues.
- **`decide`-based triage.** It goes through the Gateway.

**Gaps in foreman that we can fill:**

- **A deploy station.** Done: `ctx.ask` approval, then `alchemy deploy` in GitHub Actions. See [Deploys](#deploys).
- **Post-deploy checks.** Done: the workflow's smoke check, then the orchestrator reads the dashboard as the `climb-factory` agent.
- **Scheduled sweeps.** Done. See [Schedules](#schedules).

## Roadmap

1. **Single agent.** Done: sandbox (Docker locally, Vercel Sandbox when deployed), code and git extensions, skills, `verify`, approvals, CI, evals. Deployed to https://eve-factory-neon.vercel.app on 2026-12-19. There, `verify` passes in the cloud sandbox in about 16 seconds.
2. **GitHub intake.** The code is done: mentions, `factory` issues, red CI on `factory/*` PRs, and the channel's own checkout. `main` is protected by the "Main Protection" ruleset, which requires a PR and the `check` status. Still to do: create the GitHub App (see [GitHub intake](#github-intake)), set its Vercel env vars, redeploy, then try each trigger.
3. **Station pipeline.** Done: the analyst, the implementer and the reviewer (on a different OpenAI model), run by one `run_pipeline` workflow tool, with typed outputs, a review loop of at most 2 rounds, and a pipeline eval that pushes and deletes a scratch branch. The repo brain and the CI-fix limit (two attempts per PR) are done too.
4. **Reach the app.** Done.
   - MCP to the deployed `ClimberApi` for end-to-end checks. Done: reads only, as an `Agent` actor with `FACTORY_AGENT_TOKEN`.
   - A custom intake route. Done: in-app feedback becomes a `factory` issue.
   - Schedules for dependency and compatibility sweeps. Done: `dependency-sweep` and `stale-prs`.
   - A deploy station behind approval. Done: the `deploy` tool, `ctx.ask`, and `deploy.yml` in GitHub Actions, with prod's Alchemy state on Cloudflare.

## Running it

```bash
nvm use
# .env.local: OPENAI_API_KEY, and GH_TOKEN for pushing branches and opening PRs
bun run agent:build          # also builds the Docker sandbox template (Docker must be running)
bun run agent:dev            # TUI on :2000
bun run agent:ask "Add an optional wall angle to logged problems, with a Story"
bun run agent:eval -- --tag fast   # or: bunx eve eval --url http://127.0.0.1:2000 while eve dev runs
set -a; . ./.env.local; set +a; FACTORY_EVAL_PIPELINE=1 bunx eve eval --url http://127.0.0.1:2000 --tag pipeline   # the stations end to end; pushes and deletes a scratch branch

# Deployed (ask before deploying):
vercel deploy --prod               # not `eve deploy`, which overwrites .env.local
bunx eve remote connect --url "https://$EVE_OPERATOR_USER:$EVE_OPERATOR_PASSWORD@eve-factory-neon.vercel.app"
set -a; . ./.env.local; set +a
bun scripts/factory-run.ts "<request>"   # one task end to end; approves only gh pr create
```
