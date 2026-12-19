# eve-factory

A software factory built on [Alchemy v2](https://alchemy.run) (`alchemy`, `@alchemy.run/domain`, `@alchemy.run/cloudflare`) and Effect v4. A Vercel EVE agent will be added later.

## Tooling

- Package manager: **bun** (`bun install`, `bun run <script>`)
- TypeScript 7 (native) patched by `@effect/tsgo` for Effect diagnostics. TypeScript is pinned to a version `@effect/tsgo` supports; check its supported versions before bumping either one.
- `bun run typecheck`: type-check with Effect diagnostics
- `bun run test`: vitest (`@effect/vitest`)
- `bun run plan | dev | deploy | destroy`: Alchemy CLI (`alchemy.run.ts` is the composition root)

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
