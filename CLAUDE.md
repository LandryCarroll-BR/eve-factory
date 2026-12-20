# eve-factory

A software factory built on [Alchemy v2](https://alchemy.run) (`alchemy`, `@alchemy.run/domain`, `@alchemy.run/cloudflare`), Effect v4, and [Vercel EVE](https://eve.dev). **EVE is the agent framework**: build agents with the `eve` package, not `@alchemy.run/ai`. EVE runs on Vercel; Alchemy deploys infra to Cloudflare. A Bun workspace monorepo.

**The product: Climb Log**, a web app for an indoor boulderer. You log gym sessions problem by problem (V-grade, attempts, outcome, styles), follow a repeating training plan (capacity, strength, power, then deload; about 3-4 months per cycle), and see weekly progress. The EVE agent is the software factory that builds this app; the app's Api is shaped so an agent can call it later.

## Layout

- `packages/domain/` (`@climb/domain`): the pure model (`@alchemy.run/domain`), imports only `@alchemy.run/domain` and `effect`. One block per `<Noun>.<kind>.ts` file; folders are subdomains.
  - `ClimbSession/`: the `ClimbSession` aggregate, its commands (start, log a problem, remove one, finish), and the `ClimbSessionDetail` view.
  - `Training/`: the `TrainingPlan` aggregate (keyed by climber), `Periodization.ts` (the rule-based cycle template, pure), `ReviseCurrentCycle` (edit the running cycle's start, baseline, sessions and phase lengths; finished weeks keep their phase and workouts, and later cycles use the new settings), and the `CycleRollover` policy that schedules `EndCycle`, which plans the next cycle, and re-arms it when a revision moves the cycle's end.
  - `Climber/`: `ClimberId` and the `ClimberDashboard` view (plan, open and recent sessions, weekly progress).
  - Root: `Climbing.model.ts`, `ClimberApi.api.ts`, the `SignedIn` middleware, `CurrentActor` and `Actor` (climber, agent or system).
  - `test/`: Stories (`@alchemy.run/domain/Story`), unit tests, and `Verify` of the rules (`Climbing.verify.test.ts`, run by `bun run verify`).
- `packages/server/` (`@climb/server`): `ClimbingWorker.ts` hosts the model on Durable Objects; `Session.ts` holds passphrase sign-in, the HMAC-signed session cookie, and the factory's agent token; `ClimbingMcp.ts` serves the Api's reads over MCP at `/mcp`; `Feedback.ts` sends a climber's in-app feedback to the factory (`/api/feedback`). `test/` runs the Api in memory.
- `packages/web/` (`@climb/web`): the Effect UI app (`effect/ui`, via `@alchemy.run/domain/EffectUI`), mobile first. `App.ts` (Today, Plan, Progress tabs), `Plan.ts` (the Plan tab: the plan's settings as properties edited in place, and a sheet for phase lengths), `Feedback.ts` (the feedback form), `LogSession.ts`, `Setup.ts`, `SignIn.ts`, `entry.ts`, and `worker.ts`, which forwards `/api` to the Climbing Worker. `test/` holds Play tests.
- `alchemy.run.ts`: the stack (`ClimbingWorker`, plus the `ClimbingApp` website). Stage `prod` and the PR previews (`pr-<N>`) keep their state in the account's Cloudflare state store (`Cloudflare.state()`, the shared `alchemy-state-store` Worker, v9). Every other stage uses local state in `.alchemy/`. `stages.ts` names the app Worker per stage, so each stage's URL is fixed: `climb-log` in prod, `climb-log-<stage>` elsewhere. The Climbing Worker keeps its derived name, because renaming it would replace the script that holds the Durable Objects.
- `agent/`: the EVE factory agent. `agent.ts` holds the model (`openai("gpt-6-luna")`, called directly with no AI Gateway; the implementer station runs on `gpt-6.2-sol`), a token cap per session (`lib/limits.ts`) and the approval policy from `lib/approval.ts`, which also holds each station's policy. `instructions.md` holds the prompt. `sandbox.ts` picks the sandbox at build time: Docker locally, Vercel Sandbox on Vercel. Either way the repo is checked out at `/workspace`. `extensions/` mounts eve's code and git extensions. The root is an orchestrator that writes no code: `tools/run_pipeline.ts` runs three stations under `subagents/` (`analyst` and `reviewer`, read-only; `implementer`, which pushes `factory/*` branches), and the orchestrator opens the draft PR. `skills/` holds `domain-feature`, `ui-screen` and `ci-triage`, which the implementer reads from the shared sandbox (`$HOME/.agents/skills`), and the orchestrator's `writing-quality`. `lib/stations.ts` holds the stations' output schemas. `lib/trust.ts` decides who a turn runs as. `connections/climb.ts` reads the deployed app over that MCP endpoint, as the `climb-factory` agent. `schedules/` holds two weekly schedules: `dependency-sweep` (an unattended run) and `stale-prs` (code only, comments as the App). `memory/brain.ts` is the repo brain, a `fileMemory` slot that only attended runs write. Unattended runs can't wait for approvals, so the approval policy denies instead of asking. `instrumentation/otel.ts` records trace content. `tools/verify.ts` runs typecheck, test and plan. `tools/deploy.ts` is the deploy station: when a person asks, it checks CI on `main` or a `factory/*` branch, asks them to approve the commit (`ctx.ask`; denied on unattended runs), and dispatches `.github/workflows/deploy.yml` as the App. `lib/deploy.ts` holds its rules. `channels/github.ts` is GitHub intake through a self-managed GitHub App; it does its own PR checkout (`lib/checkout.ts`) so the sandbox keeps its egress policy and `GH_TOKEN`. `channels/feedback.ts` turns in-app feedback into a `factory` issue, with no model turn. `evals/` (repo root) holds its evals. Docs for the installed version are in `node_modules/eve/docs/`. See `docs/factory.md`.
- `docs/integration.md`: the decisions so far, and how EVE (Vercel) will call Alchemy-deployed services (Cloudflare).
- Domain reference: `node_modules/@alchemy.run/domain/skills/alchemy-domain/` (SKILL.md and references). Effect UI guides: `node_modules/effect/ai-docs/src/90_ui/`.

## Tooling

- Package manager: **bun** (`bun install`, `bun run <script>`). Packages import each other through `workspace:*` and `exports: { "./*": "./src/*.ts" }`.
- TypeScript 7 (native) patched by `@effect/tsgo` for Effect diagnostics. **TypeScript is pinned (7.0.2)** to a version `@effect/tsgo` supports; check its supported versions before bumping either one. `tsconfig.base.json` allows the unstable `effect/rpc`, `effect/http`, `effect/socket` and similar modules, and the experimental `effect/ui`, which Alchemy Domain and the app are built on.
- **Node 26** (`.nvmrc`; run `nvm use` first). EVE refuses Node prereleases such as 27-alpha.
- `bun run typecheck`: `tsc -b` over the packages (declarations go to the gitignored `.tsbuild/`), then the stack and agent.
- `bun run test`: vitest over every package plus the root. Use `bun run test`, not `bun test`: Bun's own runner can't load `@effect/vitest`.
- `bun run verify`: `Verify` checks the domain model's rules (`packages/domain/test/*.verify.test.ts`, about a minute, under Node). Run it once before you push a change under `packages/domain`, not after every edit. Outside CI it writes new rules into `test/Climbing.lock.json`: commit that file with the change. Under CI, a weakened rule or a rule missing from the lock fails. The Verify workflow (`.github/workflows/verify.yml`) runs it on PRs that touch `packages/domain` or `bun.lock`, on pushes to main, and on demand. Never set `UPDATE_VERIFY_LOCK=1` or edit the lock to make it pass: relocking a weaker rule is the user's call. The factory runs it only through its `verify` tool's `domain` step.
- `bun run plan | dev | deploy | destroy`: Alchemy CLI. `plan` needs no Cloudflare credentials but does need `APP_PASSPHRASE` and `FACTORY_AGENT_TOKEN` set. `dev` runs everything locally in workerd and prints the app URL. `deploy` and `destroy` target stage `prod` and read `.env.local`. Ask before running either. The Deploy workflow (`.github/workflows/deploy.yml`) runs `alchemy deploy --stage prod` in GitHub Actions and then `scripts/smoke-deploy.ts`. It runs by itself when CI passes on a push to `main` (a merged PR), and on `workflow_dispatch`, which is how the factory's deploy station starts it. The app is live at https://climb-log.carroll-landry.workers.dev. The Preview workflow (`.github/workflows/preview.yml`) deploys every PR to `main` as stage `pr-<N>` at https://climb-log-pr-<N>.carroll-landry.workers.dev, with its own empty data. It comments the URL on the PR and destroys the stage when the PR closes. `bun run urls` prints prod's URL and every open PR's preview URL.
- `bun run agent:dev`: EVE dev server with a TUI on :2000 (add `--no-ui` for headless). `bun run agent:ask "<prompt>"` sends one prompt to it. The agent is deployed on Vercel (project `landcar/eve-factory`, https://eve-factory-neon.vercel.app; `vercel.json` makes Vercel run `eve build`). Deploy with `vercel deploy --prod`, not `eve deploy`: `eve deploy` pulls Vercel's env into `.env.local` and overwrites it. Ask first. Talk to the deployed agent with `bunx eve remote connect --url "https://$EVE_OPERATOR_USER:$EVE_OPERATOR_PASSWORD@eve-factory-neon.vercel.app"`. To hand it a task and see it through, run `bun scripts/factory-run.ts "<request>"` with `.env.local` loaded. It streams the tool calls, approves only `gh pr create`, and denies and reports any other approval. Set `FACTORY_URL=http://127.0.0.1:2000` to use `eve dev` instead. `bun run agent:build` also builds the Docker sandbox template, so Docker must be running. `bun run agent:eval` runs `evals/`; while `eve dev` runs, use `bunx eve eval --url http://127.0.0.1:2000`.

## Secrets

- `.env.local` (gitignored) holds real values. `.env.example` lists the names only. `eve dev` loads `.env.local` itself.
- `APP_PASSPHRASE`: signs you in to the app. It is read when the stack plans, deploys or starts `dev`, and is bound to the Climbing Worker as a secret. The session-signing key is generated by Alchemy (`Alchemy.Random`) and kept in stack state.
- `FACTORY_AGENT_TOKEN` (at least 32 characters): the factory's Bearer token for the app's `/mcp`, read as `Agent("climb-factory")`. It is bound to the Climbing Worker by the stack. Set it on Vercel, with `CLIMB_MCP_URL` (the Worker's URL plus `/mcp`). `bun run plan` needs it set, as it needs `APP_PASSPHRASE`.
- `FACTORY_INTAKE_TOKEN` (at least 32 characters) and `FACTORY_INTAKE_URL` (the agent's URL plus `/eve/v1/feedback`): in-app feedback. The stack binds both to the Climbing Worker when set; they are optional, and without them the feedback form says it isn't set up. Set the token on Vercel too.
- EVE model: `OPENAI_API_KEY`, in `.env.local` locally and set as a Vercel project env var when deployed. We don't use the Vercel AI Gateway, to avoid its prepaid-credit requirement.
- Cloudflare: the Alchemy `default` profile (OAuth, in `~/.alchemy`; check with `bunx alchemy profile show`). `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` override it.
- Factory: `GH_TOKEN`, a fine-grained token for this repository only (Contents and Pull requests, read/write), in `.env.local`. The sandbox signs `gh` in with it per session. `FACTORY_BASE_BRANCH` (default `main`) picks the branch the factory checks out.
- Deploy workflow: the GitHub `production` environment holds `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `APP_PASSPHRASE`, `FACTORY_AGENT_TOKEN`, `FACTORY_INTAKE_TOKEN` and `FACTORY_INTAKE_URL`. It allows only `main` and `factory/*`. The GitHub App needs Actions (read and write) to dispatch it.
- Preview workflow: the GitHub `preview` environment, open to every branch, holds its own `APP_PASSPHRASE` and `FACTORY_AGENT_TOKEN` (never prod's), plus `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. `FACTORY_INTAKE_*` is left unset there, so a preview's feedback form doesn't file factory issues. Previews create and delete Workers, so that token must be allowed to.
- Never put secrets in tracked files.

<!-- effect-solutions:start -->
## Effect Best Practices

**IMPORTANT:** Always consult effect-solutions before writing Effect code.

1. Run `effect-solutions list` to see available guides
2. Run `effect-solutions show <topic>...` for relevant patterns (supports multiple topics)
3. Search `~/.local/share/effect-solutions/effect` for real implementations

Topics: quick-start, project-setup, tsconfig, basics, services-and-layers, data-modeling, error-handling, config, testing, cli.

Never guess at Effect patterns - check the guide first.

## Local Effect Source

The Effect v4 repository is cloned to `~/.local/share/effect-solutions/effect` for reference.
Use this to explore APIs, find usage examples, and understand implementation
details when the documentation isn't enough.
<!-- effect-solutions:end -->
