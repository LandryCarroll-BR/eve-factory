---
description: Use when a change adds or alters domain behaviour in packages/domain, such as a new field, command, rejection, event, view, policy or Api member of Climb Log.
---

# Add or change domain behaviour

The model lives in `packages/domain` on `@alchemy.run/domain`. Read the framework's own guide before you write code. It is in the checkout:

- `node_modules/@alchemy.run/domain/skills/alchemy-domain/SKILL.md`
- `node_modules/@alchemy.run/domain/skills/alchemy-domain/references/` (`building-blocks.md`, `modeling.md`, `testing.md`, `layout.md`)

For Effect patterns, run `effect-solutions show <topic>` if it is installed. Otherwise search `node_modules/effect/` for real usages. Never guess at an Effect API: find an example first.

## Procedure

1. **Find the subdomain.** It is `ClimbSession/`, `Training/` or `Climber/`. Read its aggregate, its commands and the view that clients read. Then read the matching section of `packages/domain/test/Climbing.story.test.ts`.
2. **Write the Story first.** Add `it.effect(...)` cases to `packages/domain/test/Climbing.story.test.ts` with `Story.make(Climbing, { layer: ClimbingHandlers })`, using `given`, `when`, `then`, `rejected`, `view` and `as(actor)`. Cover:
   - the happy path
   - every rejection the change adds
   - authorization: the climber, another climber (`NotYours`), and an agent (`agent(...)`)
3. **Implement it, one block per file**, named `<Noun>.<kind>.ts`. The kinds are `aggregate`, `command`, `event`, `rejection`, `view`, `policy`, `api`, `id` and `context`.
   - `decide` is pure. It returns events or a declared rejection, and reads time only from `now`. Never use `Date.now()`, randomness or IO.
   - `evolve` and `reply` are total.
   - An event carries the outcome that `decide` worked out, not the raw input.
   - Clients read through views, never through aggregates. Update the view that shows the new data.
   - Every Api member in `ClimberApi.api.ts` has a `description`.
   - Never throw. Fail with tagged errors.
   - The domain imports only `@alchemy.run/domain` and `effect`.
4. **Register it.** Wire new blocks into `Climbing.model.ts`, and into `ClimberApi.api.ts` if clients call them.
5. **Follow the change outward.** If the Api changed, check `packages/server/test/ClimberApi.test.ts`. If the UI shows the data, load the `ui-screen` skill.
6. **Run `verify`** until it passes, then commit and push the branch.

## Keep it small

Make the smallest change that helps the climber. Don't refactor neighbouring blocks while you're there. Mention that refactor in your `notes` instead, for the PR description.
