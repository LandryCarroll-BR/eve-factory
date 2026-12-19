# eve-factory

A software factory built on [Alchemy v2](https://alchemy.run) (`alchemy`, `@alchemy.run/domain`, `@alchemy.run/cloudflare`), Effect v4, and [Vercel EVE](https://eve.dev). **EVE is the agent framework**: build agents with the `eve` package, not `@alchemy.run/ai`. EVE runs on Vercel; Alchemy deploys infra to Cloudflare. Single package; no monorepo. The product is not chosen yet: only groundwork exists.

## Layout

- `alchemy.run.ts`: the Alchemy stack (composition root). It uses local state in `.alchemy/` and registers Cloudflare providers, but has no resources yet.
- `src/domain/`: the pure domain model (`@alchemy.run/domain`). One block per `<Noun>.<kind>.ts` file; it imports only `@alchemy.run/domain` and `effect`. `Factory.model.ts` is an empty placeholder.
- `src/`: future infra or adapters (Workers, stores), one Resource or Layer per file.
- `test/`: `@effect/vitest` tests.
- `agent/`: the EVE agent (`agent.ts` holds the model, `openai("gpt-6.3-astra")`, called directly with no AI Gateway; `instructions.md` holds the prompt; tools go in `agent/tools/`). Docs for the installed version are in `node_modules/eve/docs/`.
- `docs/integration.md`: the decisions so far, and how EVE (Vercel) will call Alchemy-deployed services (Cloudflare).

## Tooling

- Package manager: **bun** (`bun install`, `bun run <script>`)
- TypeScript 7 (native) patched by `@effect/tsgo` for Effect diagnostics. **TypeScript is pinned (7.0.2)** to a version `@effect/tsgo` supports; check its supported versions before bumping either one.
- **Node 26** (`.nvmrc`; run `nvm use` first). EVE refuses Node prereleases such as 27-alpha.
- `bun run typecheck`: type-check with Effect diagnostics
- `bun run test`: vitest (`@effect/vitest`)
- `bun run plan | dev | deploy | destroy`: Alchemy CLI. `plan` needs no credentials. Ask before running `deploy` or `destroy`.
- `bun run agent:dev`: EVE dev server with a TUI on :2000 (add `--no-ui` for headless). `bun run agent:ask "<prompt>"` sends one prompt to it. To deploy, run `eve deploy` (Vercel); ask first.

## Secrets

- `.env.local` (gitignored) holds real values. `.env.example` lists the names only. `eve dev` loads `.env.local` itself.
- EVE model: `OPENAI_API_KEY`, in `.env.local` locally and set as a Vercel project env var when deployed. We don't use the Vercel AI Gateway, to avoid its prepaid-credit requirement.
- Cloudflare: the Alchemy `default` profile (OAuth, in `~/.alchemy`; check with `bunx alchemy profile show`). `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` override it.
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
