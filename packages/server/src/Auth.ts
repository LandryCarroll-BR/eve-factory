import { BetterAuth, type BetterAuthApiError } from "@alchemy.run/better-auth"
import type { RuntimeContext } from "alchemy"
import type { HttpEffect } from "alchemy/Http"
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

/** A signed-in session, as far as the Worker cares: who, and until when. */
export interface AuthSession {
  readonly user: { readonly id: string; readonly name: string }
  readonly session: { readonly expiresAt: Date }
}

/** What the Worker needs from Better Auth: its routes, and the session behind a request. */
export class Auth extends Context.Service<
  Auth,
  {
    /** Better Auth's routes, served under `/api/auth`. */
    readonly fetch: HttpEffect<RuntimeContext>
    /** The session the request's cookie names, or null when there is none. */
    readonly getSession: (
      headers: Headers,
    ) => Effect.Effect<AuthSession | null, BetterAuthApiError, RuntimeContext>
  }
>()("Climbing/Auth") {}

/**
 * Email and password accounts, kept in the Worker's D1 database. Alchemy makes
 * and keeps the signing secret for each stage. There is no `baseURL`: the app
 * Worker forwards the original request, so Better Auth reads the origin from it.
 */
export const AuthLive = Layer.effect(
  Auth,
  BetterAuth({ basePath: "/api/auth", emailAndPassword: { enabled: true } }),
)
