# PRD: Email and password accounts for Climb Log, with data scoped per user

> Written for the coding agent that will build it. That agent starts with no context, so everything it needs is here or linked from here. Work on branch `feat/accounts`, cut from `main`.

## 1. Summary

Climb Log has one hard-coded climber, `me`. Anyone with the shared `APP_PASSPHRASE` signs in as that climber. This PRD replaces the passphrase with real accounts (email and password) using **Better Auth through Alchemy** (https://alchemy.run/better-auth/). After the change, each user's sessions, training plan and dashboard belong to that user alone.

The domain model already enforces ownership:
- Every command and view checks `CurrentActor` against a `ClimberId` (`packages/domain/src/mayActFor.ts`).
- The plan and dashboard Durable Objects are keyed by `ClimberId`.

So the work is mostly at the edges: who the session names, the sign-in UI, infrastructure and docs. **No aggregate, view or rule in `packages/domain` changes.**

## 2. Goals
1. A visitor can create an account (name, email, password), sign in, and sign out.
2. A signed-in user's `ClimberId` is their Better Auth user id. Every Api call and live read runs as `Climber(<user id>)`.
3. A user can't read or change another user's data. The existing `NotYours` rejections cover this.
4. The factory agent's MCP access keeps working with `FACTORY_AGENT_TOKEN`.
5. Each Alchemy stage (prod, `pr-<N>` previews, local dev) gets its own Better Auth database, migrated on deploy.

## 3. Non-goals
- Email verification, password reset, OAuth and social providers, and rate-limit tuning.
- Migrating prod's existing `me` data. **Decision: start fresh.** That data stays in its Durable Objects, and no account can reach it.
- Invite-only or closed sign-up. **Decision: open sign-up.**
- Changing the domain model, its rules or `test/Climbing.lock.json`.

## 4. Decisions already made
| Topic | Decision |
|---|---|
| Who can sign up | Anyone with the URL |
| Existing prod data | Left unreachable, not migrated |
| Agent access (`/mcp`) | Keeps its Bearer token and acts as `Agent("climb-factory")`, which may read any climber (`allows()` in `mayActFor.ts`). It must be given a climber id; it no longer assumes `me`. |
| Auth library | `@alchemy.run/better-auth` (Better Auth on Cloudflare D1), not hand-rolled |
| Session cookie | Better Auth's own cookie. The HMAC `climb_session` cookie is removed. |

## 5. Reference implementation
Follow Alchemy's **`examples/cloudflare-domain-better-auth`** (GitHub: `alchemy-run/alchemy`, path `examples/cloudflare-domain-better-auth`). It uses the same stack as this repo: Domain, an Effect UI app, `/api` forwarded to a Durable Object Worker, and an `RpcMiddleware`. Read these files first (`gh api repos/alchemy-run/alchemy/contents/examples/cloudflare-domain-better-auth/<path> -H "Accept: application/vnd.github.raw"`):

| File | What to take from it |
|---|---|
| `src/Auth.ts` | `Auth` service type and `AuthLive` over `BetterAuth({...})` |
| `src/Database.ts` | `Cloudflare.D1.Database("AuthDb")` |
| `src/Session.ts` | RpcMiddleware server half: `auth.getSession(new Headers(...))`, `RuntimeContext.phantom` |
| `src/NotesWorker.ts` | Layer wiring with `CloudflareD1(AuthDb)`, the `nodejs_compat` flag, `/api/auth/*` routing |
| `src/web/auth.ts`, `src/web/entry.ts` | Browser client from `@alchemy.run/better-auth/Client`, `getSession()` before mount |
| `test/SignIn.test.ts` | In-memory `BetterAuth` with `Memory()`, served by `NodeHttpServer.layerTest`, and cookie-carrying Api clients |

That example uses social sign-in. Use `emailAndPassword: { enabled: true }` instead, as the tutorial at https://alchemy.run/better-auth/tutorial/part-1/ does. Migration behavior: https://alchemy.run/better-auth/guides/migrations.

## 6. Requirements

### 6.1 Dependencies
- **R1.** In `packages/server`, add these dependencies:
  - `@alchemy.run/better-auth`, at the exact version of `alchemy` in the lockfile (currently `2.0.0-beta.88`)
  - `better-auth@^1.7.5`
  - `kysely@^0.29.4`

  Add `@effect/platform-node` as a devDependency.
- **R2.** In `packages/web`, add `@alchemy.run/better-auth` and `better-auth`.
- Use `bun install`. The package declares a peer pin on `@cloudflare/workers-types` that is older than ours. A peer warning is acceptable. A typecheck failure is not.

### 6.2 Server (`packages/server/src`)
- **R3.** New `Database.ts`: `export const AuthDb = Cloudflare.D1.Database("AuthDb")`.
- **R4.** New `Auth.ts`: the `Auth` service and `AuthLive`.
  - Call `BetterAuth({ basePath: "/api/auth", emailAndPassword: { enabled: true } })`.
  - **No `secret` and no `baseURL`.** Alchemy makes and keeps the secret for each stage. The app Worker forwards the original request, so Better Auth derives the right origin from it.
  - The `getSession` type must expose `session.expiresAt` as well as `user.id` and `user.name`.
- **R5.** `Session.ts`:
  - **Remove:** `OWNER`, `SessionKey`, `SessionKeyLive` (the `Alchemy.Random("SessionKey")`), `Passphrase`, `PassphraseLive`, `Claims`, `signSession`, `verifySession`, `tokenOf`, `sessionOf` and `sessionRoute`.
  - **Keep:** `AgentToken`, `AgentTokenLive`, `FACTORY_AGENT` and `bearerOf`.
  - **Constant-time compare:** the agent token is compared by HMAC-ing both values, which today uses the session key. Keep that technique, but key the HMAC with 32 random bytes from `crypto.getRandomValues`, made once per isolate.
  - **`SignedInLive`:**
    1. A Bearer that matches the agent token runs as `FACTORY_AGENT`.
    2. Otherwise call `auth.getSession(new Headers(headers))`.
    3. If it returns `null`, fail with `Unauthorized`.
    4. If the lookup fails, die, as the example does.
    5. If there is a session, run `Domain.setExpiry(session.expiresAt)` and provide `CurrentActor` as `climber(ClimberId.make(user.id))`.
    6. Wrap the whole thing in `Effect.provide(RuntimeContext.phantom)`.
  - **`climberOf(headers)`:** same contract as today. It returns `Option<Climber>`, and an agent Bearer is never a climber. It is now built on `auth.getSession`.
- **R6.** `ClimbingWorker.ts`:
  - Add `compatibility: { flags: ["nodejs_compat"] }`.
  - Layers: remove `SessionKeyLive` and `PassphraseLive`, and add `AuthLive` provided by `CloudflareD1(AuthDb)` (from `@alchemy.run/better-auth/CloudflareD1`).
  - Routing: send `/api/auth` and `/api/auth/*` to `auth.fetch`, **before** the `/api` catch-all. Remove the `/api/session` route.
  - `feedbackRoute` is provided `Auth` instead of `SessionKey`.
  - Keep the comment on the Worker's name. The Worker must keep its derived name, because renaming it would replace the script that holds the Durable Objects.
- **R7.** `Feedback.ts`: uses the new `climberOf`. Its behavior and responses don't change.
- **R8.** `ClimbingMcp.ts`: no change.

### 6.3 Domain (`packages/domain/src`)
- **R9.** In `SignedIn.middleware.ts`, remove `SESSION_COOKIE`. Keep `SignedIn`, `Unauthorized` and `signedInClient`.

### 6.4 Web (`packages/web/src`)
- **R10.** New `auth.ts`: `export const auth = BetterAuthClient.make()` (`@alchemy.run/better-auth/Client`).
- **R11.** `entry.ts`:
  - Remove `CLIMBER` and `hasSession`.
  - Before mounting, call `auth.getSession()`.
  - If it returns `null`, mount `SignIn`.
  - If it returns a session, mount `App` with `climberId: ClimberId.make(data.user.id)`.
- **R12.** `SignIn.ts`:
  - **Two modes:** "Sign in" (email, password) and "Create account" (name, email, password), with a link to switch between them.
  - **Field attributes:** `autocomplete="email"` on the email field. On the password field, `current-password` when signing in and `new-password` when creating an account.
  - **Submitting:** calls `auth.signIn.email` or `auth.signUp.email`. On success, `location.reload()`, as today.
  - **Errors:** a failure shows the message Better Auth returns in `role="alert"`, falling back to "Couldn't reach the server".
  - **Style:** keep the existing card and brand markup and classes.
- **R13.** `App.ts`:
  - Add a "Sign out" button in the header, beside `Feedback` (around line 404).
  - It calls `auth.signOut()` and then `location.reload()`.
  - Put the client calls behind an Effect UI `Command`, as `SignIn.ts` does, so tests can stub them.

### 6.5 Stack, CI and scripts
- **R14.** `alchemy.run.ts` should need no change, because the D1 binding comes from the Worker's layer. `bun run plan` must list `AuthDb`.
- **R15.** Remove `APP_PASSPHRASE` from:
  - `.github/workflows/deploy.yml`
  - `.github/workflows/preview.yml`, including the header comment and the PR comment text that mentions the preview passphrase; that text should now say to create an account
  - `.env.example`
  - `agent/tools/verify.ts`, including its `plan` step and comment
- **R16.** `scripts/smoke-deploy.ts`:
  - Add a check that `GET <APP_URL>/api/auth/ok` answers 200, which shows Better Auth and D1 are live.
  - Keep the MCP dashboard read. A climber id with no data reads as null, which still proves the token works.
- **R17.** `agent/connections/climb.ts:22`: replace "The app's one climber is `me`" with wording that the user must supply the climber id to read.

### 6.6 Docs
- **R18.** Update these for accounts, and remove every mention of the passphrase:
  - `CLAUDE.md`:
    - the `packages/server` line
    - the requirements for `bun run plan`
    - the `APP_PASSPHRASE` bullet: replace it with a bullet on Better Auth, its per-stage D1 and its Alchemy-managed secret
    - the production and preview environment secret lists
  - `docs/integration.md` (the Auth section, lines 28-30, and line 66)
  - `docs/factory.md` (lines 81, 126 and 211)
  - `agent/instructions.md` (line 8)
  - `agent/skills/ui-screen/SKILL.md` (line 24)

### 6.7 Tests
- **R19.** `packages/server/test/ClimberApi.test.ts` and `Feedback.test.ts`: replace `signSession` with real sign-ups.
  - Build a test `Auth` from `BetterAuth({ basePath: "/api/auth", baseURL, secret: "<test secret ≥32 chars>", emailAndPassword: { enabled: true } })` over `Memory()`.
  - Serve it with `NodeHttpServer.layerTest`, as `test/SignIn.test.ts` in the example does.
  - Add a helper that POSTs `/api/auth/sign-up/email` and returns `{ cookie, climberId }`.

  Required cases:
  1. A signed-up user starts a session, logs a problem and reads it on their dashboard.
  2. User A gets `NotYours` on user B's dashboard and on B's session.
  3. A call with no cookie fails with `Unauthorized`.
  4. After `POST /api/auth/sign-out`, the old cookie fails with `Unauthorized`.
  5. Feedback is refused (401) without a session, and with the agent Bearer.
  6. Feedback is accepted with a signed-in cookie.
- **R20.** `ClimbingMcp.test.ts`: drop `SessionKey`. The agent token still reads any key, and a wrong token still gets `Unauthorized`.
- **R21.** The Play tests in `packages/web/test` stub `SignedIn` and stay as they are. Add a Play test for `SignIn`:
  - Switching modes shows the name field.
  - A stubbed failure shows the alert.

## 7. Acceptance criteria
- [ ] `bun run typecheck` passes.
- [ ] `bun run test` passes, including every case in R19 to R21.
- [ ] `bun run verify` passes, and `packages/domain/test/Climbing.lock.json` is unchanged.
- [ ] `bun run plan` succeeds with only `FACTORY_AGENT_TOKEN` set (no `APP_PASSPHRASE`) and lists `AuthDb`.
- [ ] `git grep -i passphrase` finds nothing outside git history.
- [ ] Manual run with `bun run dev`:
  - Create account A and log a problem.
  - Sign out, then create account B. B sees an empty Today and no plan.
  - Sign in as A, and A's data is back.
  - A wrong password shows an error.
  - Feedback works while signed in.
- [ ] The PR preview deploys with its own D1 database, and you can sign up at the preview URL.

## 8. Repo rules the implementer must follow
- **Node and bun:** Node 26 (`nvm use`). Use `bun`, and `bun run test`, never `bun test`.
- **Effect code:** consult `effect-solutions` before writing it (see `CLAUDE.md`). Effect v4 source is at `~/.local/share/effect-solutions/effect`.
- **The Verify lock:** never set `UPDATE_VERIFY_LOCK=1`, and never edit `Climbing.lock.json` to make Verify pass.
- **Deploying:** do **not** run `bun run deploy`, `bun run destroy` or `vercel deploy`. Deploying happens through CI after merge.
- **Git:** work on branch `feat/accounts` from `main`, and open a PR to `main`. Never put secrets in tracked files.

## 9. Owner steps before merge (not for the agent)
- Add **D1: Edit** to the Cloudflare API tokens in the `production` and `preview` GitHub environments. This is the only new permission; previews create and delete a database each.
- After merge, delete `APP_PASSPHRASE` from both environments and from `.env.local`.
- Expect prod to start with no accounts. The first person to sign up gets an empty log.
