---
description: Use when a change touches the Climb Log web app in packages/web, such as a screen, tab, form or what the app shows from a view.
---

# Change the web app

`packages/web` is an Effect UI app (`effect/ui`, experimental, used through `@alchemy.run/domain/EffectUI`). It is mobile first.

- `App.ts` holds the Today, Plan and Progress tabs.
- `LogSession.ts`, `Setup.ts` and `SignIn.ts` are the other screens.
- `worker.ts` forwards `/api` to the Climbing Worker.

Effect UI is new, and your training data barely covers it. Read the guides before writing UI code:

- `node_modules/effect/ai-docs/src/90_ui/index.md`, then the relevant chapters: `01_basics`, `04_data`, `05_state`, `06_forms`, `08_routing` and `10_testing`
- `node_modules/@alchemy.run/domain/skills/alchemy-domain/references/frontend.md`

## Procedure

1. Read the screen you are changing and the domain view it reads from. The UI reads views and never reads aggregates.
2. If the data isn't in a view yet, change the domain first (the `domain-feature` skill).
3. Follow the patterns already in the file you're editing. Write a Play test in `packages/web/test/`, modelled on `LogSession.test.ts`.
4. Design for a phone at the gym: one-thumb input, large targets, and few steps to log a problem.
5. Run `verify`. `bun run dev` needs a passphrase and a browser, so it isn't part of `verify`. In your `notes`, say which screens a person should check by hand; they go in the PR description.
