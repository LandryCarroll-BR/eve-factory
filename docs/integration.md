# EVE ⇄ Alchemy: integration notes

Not wired yet. This records what's decided and the facts behind it.

## Decided (2026-12-18)

- **The agent framework is EVE.** Build the software factory's agent(s) with the `eve` package: `defineAgent`, tools in `agent/tools/`, subagents in `agent/subagents/`. We don't use `@alchemy.run/ai` or domain AI processes for agent logic.
- **EVE runs on Vercel.** Deploy with `eve deploy` (after `eve link`).
- **Model:** `openai("gpt-6.3-astra")` from `eve/models/openai`. It calls OpenAI directly with `OPENAI_API_KEY`, with no Vercel AI Gateway.
  - We rejected the Gateway with BYOK: it needs a prepaid Gateway credit balance, and failed BYOK calls fall back to Vercel's keys, billed to those credits.
  - Source: `node_modules/eve/docs/reference/_parts/typescript-api/provider-models.md`.
- **Infra is on Cloudflare, deployed by Alchemy,** using the `default` Alchemy profile (Cloudflare OAuth). State is still local (`.alchemy/`).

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
- **Shared state:** before CI or a second machine deploys the stack, move Alchemy state off local disk to `Cloudflare.state()`.

## Sources

- EVE: [getting-started](https://eve.dev/docs/getting-started), [agent-config](https://eve.dev/docs/agent-config), [cli](https://eve.dev/docs/reference/cli). Versioned copies are in `node_modules/eve/docs/`.
- Alchemy: [getting-started](https://alchemy.run/getting-started), [file layout](https://alchemy.run/project-structure/file-layout), [domain](https://alchemy.run/domain), [providers](https://alchemy.run/providers). Alchemy has no Vercel provider.
