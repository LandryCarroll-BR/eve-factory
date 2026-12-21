import { createAuthClient } from "better-auth/client"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"

/** A call to Better Auth failed: the server answered with an error, or wasn't reached. */
export class AuthError extends Data.TaggedError("AuthError")<{ readonly message: string }> {}

/** Who is signed in, as far as the app cares. */
export interface SignedInUser {
  readonly id: string
  readonly name: string
}

/** The Better Auth calls the app makes, as Effects. */
export interface AuthClientShape {
  /** The signed-in user, or null when the browser has no session. */
  readonly getSession: Effect.Effect<SignedInUser | null, AuthError>
  readonly signIn: (input: { readonly email: string; readonly password: string }) => Effect.Effect<void, AuthError>
  readonly signUp: (input: {
    readonly name: string
    readonly email: string
    readonly password: string
  }) => Effect.Effect<void, AuthError>
  readonly signOut: Effect.Effect<void, AuthError>
}

/** What Better Auth's browser client resolves with: its data, or an error. */
interface Answer<A> {
  readonly data: A | null
  readonly error: { readonly message?: string | undefined; readonly statusText: string } | null
}

const UNREACHABLE = "Couldn't reach the server"

const call = <A>(run: () => Promise<Answer<A>>) =>
  Effect.tryPromise({ try: run, catch: () => new AuthError({ message: UNREACHABLE }) }).pipe(
    Effect.flatMap(({ data, error }) =>
      error === null
        ? Effect.succeed(data)
        : Effect.fail(new AuthError({ message: error.message || error.statusText || UNREACHABLE })),
    ),
  )

/** Better Auth's browser client on the page's own origin, which forwards `/api/auth` to the Climbing Worker. */
const browserClient = (): AuthClientShape => {
  const client = createAuthClient({ basePath: "/api/auth" })
  return {
    getSession: call(() => client.getSession()).pipe(
      Effect.map((data) => (data ? { id: data.user.id, name: data.user.name } : null)),
    ),
    signIn: (input) => Effect.asVoid(call(() => client.signIn.email(input))),
    signUp: (input) => Effect.asVoid(call(() => client.signUp.email(input))),
    signOut: Effect.asVoid(call(() => client.signOut())),
  }
}

/**
 * The app's Better Auth client. The default talks to the page's origin; tests
 * provide their own, so no component reaches the network on its own.
 */
export const AuthClient = Context.Reference<AuthClientShape>("climb/AuthClient", { defaultValue: browserClient })
