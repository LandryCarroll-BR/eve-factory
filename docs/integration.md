# EVE ⇄ Alchemy: integration notes

Not wired yet. This records what's decided and the facts behind it.

## Decided (2026-12-18)

- **The agent framework is EVE.** Build the software factory's agent(s) with the `eve` package: `defineAgent`, tools in `agent/tools/`, subagents in `agent/subagents/`. We don't use `@alchemy.run/ai` or domain AI processes for agent logic.
- **EVE runs on Vercel.** Deploy with `eve deploy` (after `eve link`).
- **Model:** `openai("gpt-6-luna")` from `eve/models/openai` for the orchestrator, analyst and reviewer, and `gpt-6.2-sol` for the implementer. It calls OpenAI directly with `OPENAI_API_KEY`, with no Vercel AI Gateway.
  - We rejected the Gateway with BYOK: it needs a prepaid Gateway credit balance, and failed BYOK calls fall back to Vercel's keys, billed to those credits.
  - Source: `node_modules/eve/docs/reference/_parts/typescript-api/provider-models.md`.
- **Infra is on Cloudflare, deployed by Alchemy,** using the `default` Alchemy profile (Cloudflare OAuth).
- **Deployed (2026-12-18):** stage `prod`, with `bun run deploy`, which runs `alchemy deploy --stage prod --env-file .env.local`.
  - App: https://ascent.carroll-landry.workers.dev (since 2026-12-21; it was `climb-log.carroll-landry.workers.dev` from 2026-12-20, and `eve-factory-climbingapp-prod-dr355xe65jjtduy2…` before). It serves the UI and forwards `/api` to the Climbing Worker.
  - Api: https://eve-factory-climbingworker-prod-vl6bozqd2fnxwemf.carroll-landry.workers.dev.

## Decided: shared Alchemy state (2026-12-19)

- **Stage `prod` keeps its state on Cloudflare,** in `Cloudflare.state()` with the account pinned. So do the PR previews (`pr-<N>`, since 2026-12-20), so their later workflow runs can update and destroy them. Every other stage, including `alchemy dev` and the factory's `verify` plan, stays in local state in `.alchemy/`. `alchemy.run.ts` picks the store from the `Stage`.
- **The store is the account's shared `alchemy-state-store` Worker,** upgraded in place from v8 to v9 with `alchemy state bootstrap`. Other projects in the account that use it need an Alchemy version that speaks v9.
- **How it moved:** `alchemy state migrate` moves stages only into AWS stores. So the six `eve-factory/prod` records and the stack output were copied from the local store with `Alchemist.State.store` (`list`, `get`, `set`, `setOutput`), then `alchemy plan --stage prod` showed no changes. The local copy in `.alchemy/state/eve-factory/prod/` is stale now. Don't deploy from it.

## Decided: the first app, Climb Log, now Ascent (2026-12-18)

- **Product:** an indoor bouldering log and periodized training planner, described in `CLAUDE.md`. The EVE agent is the software factory that builds it. It is not part of the app.
- **Monorepo:** a Bun workspace with `packages/domain`, `packages/server` and `packages/web`, following Alchemy's reference layout. Package boundaries keep the domain free of infrastructure.
- **Frontend: Effect UI over Foldkit.** `effect/ui` ships in `effect@4.2.x`, and `@alchemy.run/domain/EffectUI` adapts the Api to it. Both are experimental. Effect UI continues Foldkit's work, so we start there instead of migrating later. The stack hosts the app with `Cloudflare.Website.EffectUI`, which needs `@alchemy.run/frontend-frameworks`.
- **Auth: accounts through Better Auth.** Anyone with the URL can create an account (name, email, password) with `@alchemy.run/better-auth`. Its users and sessions live in a D1 database per stage (`AuthDb`, migrated on deploy), and Alchemy makes and keeps its signing secret. An account's user id is its `ClimberId`, so `SignedInLive` (`packages/server/src/Session.ts`) runs each call as `Climber(<user id>)`, and `mayActFor` keeps each account to its own data. Better Auth's routes are under `/api/auth`.
  - Live reads go over WebSocket, so they need Better Auth's session cookie: a WebSocket upgrade can't carry an `Authorization` header. The app and `/api` share one origin, so the cookie is first-party.
  - The factory isn't an account: it sends `FACTORY_AGENT_TOKEN` as a Bearer token and acts as `Agent("climb-factory")`, which may read any climber's data by id.
  - The data of the old single climber, `me`, stays in its Durable Objects, and no account can reach it.
- **Plans repeat by scheduling.** `CycleRollover` schedules `EndCycle` for each cycle's end date. `EndCycle` records `CycleEnded` and the next `CyclePlanned` in one commit.
- **Deferred:** a D1 projection, and a paged session-history query. The dashboard view keeps the 20 latest sessions and 104 weeks of stats, which is enough for now.

## Decided: the factory's first slice (2026-12-18)

- **Intake:** GitHub issues and PRs through `githubChannel`. Comments that mention `@climb-factory`, issues labelled `factory`, and failed CI on PRs all start a session. Red CI starts a run only on the factory's own `factory/*` branches. The channel (`agent/channels/github.ts`) uses a self-managed GitHub App for webhooks and comments. Code is still pushed, and PRs opened, with `GH_TOKEN` in the sandbox. Setup is in `docs/factory.md`.
- **Sandbox:** `DefaultSandbox` (`agent/sandbox.ts`). It is Docker locally, using the eve-git image. On Vercel it is a Vercel Sandbox from eve's base image, and `installCodeTooling` adds `gh`, because the eve-git image isn't in Vercel's registry. Both install Bun and check the repo out at `/workspace`.
- **Deployed (2026-12-19):** Vercel project `landcar/eve-factory`, https://eve-factory-neon.vercel.app.
  - `vercel.json` sets `bun install` and `bunx eve build`. Without it, the "Other" preset deploys an empty site.
  - Deploy with `vercel deploy --prod`. `eve deploy` pulls Vercel's development env into `.env.local` and overwrites local secrets.
  - The HTTP routes need the operator login (`EVE_OPERATOR_USER` / `EVE_OPERATOR_PASSWORD`, HTTP Basic). Local `eve dev` callers also get in.
  - The project is connected to the GitHub repo, so every push builds a deployment, including the factory's own `factory/*` branches.
- **Output:** draft PRs on `factory/*` branches only. Every approval rule is in `agent/lib/approval.ts`. Branch protection and a repo-scoped token are the real limits.
- **Not used yet:** `decide` and `auto()` approvals, and eval judges. Their default models go through the AI Gateway.
- See `docs/factory.md` for the capability map, what we took from Vercel's factory template, and the roadmap.

## Decided: how the agent reaches the app (2026-12-19)

- **MCP on the Worker.** The Climbing Worker serves `DomainAi.toMcp(ClimberApi)` at `/mcp`. It uses `McpServer.layerHttpRequestScoped` and protocol `2026-07-28`, which a Worker needs. `agent/connections/climb.ts` connects eve to it.
- **A separate secret.** The connection sends `FACTORY_AGENT_TOKEN` as a Bearer token. `SignedInLive` maps it to `Agent("climb-factory")`. The stack binds the token to the Worker as a secret, and it is a Vercel env var for the agent, with `CLIMB_MCP_URL`.
- **Reads only:** `ClimberDashboard.get` and `ClimbSessionDetail.get`. Commands stay off MCP, so the factory can't change the climber's data.
- **The Worker's own URL** serves `/mcp`. The app's Worker forwards only `/api`.

## Decided: deploys (2026-12-19)

- **The factory deploys through GitHub Actions,** not from its sandbox. The `deploy` tool dispatches `.github/workflows/deploy.yml` as the GitHub App after a person approves the commit. The workflow runs `alchemy deploy --stage prod` with Cloudflare API-token credentials (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) from the `production` environment.
- **One approval,** the tool's `ctx.ask`. The `production` environment has no required reviewers. It only holds the secrets and limits deploys to `main` and `factory/*`.
- **`main` or a `factory/*` branch,** with CI's `check` green. A branch that changes `.github/` can't deploy.
- See `docs/factory.md` → Deploys.

## Decided: one app URL, PR previews, deploy on merge (2026-12-20)

- **One short URL for the app, kept for good:** https://ascent.carroll-landry.workers.dev, so a phone can save it to the Home Screen. `stages.ts` gives the app Worker a fixed name (`ascent`) instead of Alchemy's derived, hashed name. We chose this over a custom domain, which would need a zone in the account. Renaming replaced the app Worker once. It holds no state, so the cost was a new sign-in and saving the icon again. The Climbing Worker keeps its derived name, because its script holds the Durable Objects. On 2026-12-21 the app was renamed from Climb Log to Ascent, and the app Worker was replaced a second time, from `climb-log` to `ascent`, at the same cost.
- **Deploy on merge.** `deploy.yml` also runs when CI passes on a push to `main`, and deploys the commit CI checked (`workflow_run.head_sha`). `workflow_dispatch` stays for the factory's deploy station and for manual runs.
- **A preview per PR.** `preview.yml` deploys each PR to `main` from this repository (forks are skipped) as stage `pr-<N>`. Each is a full copy of the stack with its own Workers and empty Durable Object data, at `ascent-pr-<N>`. The URL shows on the PR as "View deployment" and in a comment the workflow keeps up to date. Closing the PR destroys the stage. Cloudflare's Worker Previews (`preview.of`) are a private beta, so we use plain stages.
- **Preview secrets are not prod's.** The `preview` environment has its own agent token and no feedback intake, and each preview has its own accounts database. A PR can change the workflow it runs, so prod's secrets stay where only `main` and `factory/*` reach them.
- **Finding the URLs:** `bun run urls`, the PR comment, the job summaries, and the repo's Environments page.

## How they connect (planned)

EVE on Vercel calls services that Alchemy deploys to Cloudflare, such as Workers and `@alchemy.run/domain` Apis, over HTTPS:

```
Vercel: EVE agent ──(agent/tools/*.ts, HTTPS + bearer token)──▶ Cloudflare: Worker / Domain Api (alchemy.run.ts)
```

- An EVE tool wraps each call. The tool owns the HTTP client and input schema; the Cloudflare side owns the business rules.
- Shared secret: generate it once. Bind it in the Alchemy stack (`Alchemy.Secrets`) and set it as a Vercel env var. Never put it in tracked files.
- The Worker URL reaches EVE as a Vercel env var for now. Alchemy has no Vercel provider, so it can't set it automatically.

## Watch out for

- **Self-hosting fallback:** if Vercel hosting ever becomes a problem, run `eve build` then `eve start` as a plain Node server. It needs Postgres for the Workflow world and a reverse proxy. Alchemy can deploy it as a container (Fly, Railway or Docker). See [self-hosting](https://eve.dev/docs/guides/deployment/self-hosting).

## Sources

- EVE: [getting-started](https://eve.dev/docs/getting-started), [agent-config](https://eve.dev/docs/agent-config), [cli](https://eve.dev/docs/reference/cli). Versioned copies are in `node_modules/eve/docs/`.
- Alchemy: [getting-started](https://alchemy.run/getting-started), [file layout](https://alchemy.run/project-structure/file-layout), [domain](https://alchemy.run/domain), [providers](https://alchemy.run/providers). Alchemy has no Vercel provider.
