import * as Domain from "@alchemy.run/domain"
import { type Actor, agent } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SignedIn, Unauthorized } from "@climb/domain/SignedIn.middleware"
import { RuntimeContext } from "alchemy"
import * as Config from "effect/Config"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Headers from "effect/http/Headers"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import { Auth } from "./Auth.ts"

/**
 * The software factory (`agent/connections/climb.ts`) sends this as its Bearer
 * token and acts as {@link FACTORY_AGENT}. It is separate from the climbers'
 * accounts, so it can be rotated on its own.
 */
export class AgentToken extends Context.Service<AgentToken, Redacted.Redacted<string>>()(
  "Climbing/AgentToken",
) {}

/**
 * Read from `FACTORY_AGENT_TOKEN` at deploy time, and bound to the Worker as a
 * secret. At least 32 characters (`openssl rand -hex 32`), so an empty or
 * guessable token can't stand in for it.
 */
export const AgentTokenLive = Layer.effect(
  AgentToken,
  Config.schema(Schema.Redacted(Schema.String.check(Schema.isMinLength(32))), "FACTORY_AGENT_TOKEN"),
)

/** Who a request with the agent token acts as. */
export const FACTORY_AGENT = agent("climb-factory")

const encoder = new TextEncoder()

/** A random HMAC key, made once per isolate. It only serves {@link sameSecret}, so it needn't outlive the isolate. */
let compareKey: Promise<CryptoKey> | undefined
const hmacKey = () =>
  (compareKey ??= crypto.subtle.importKey(
    "raw",
    crypto.getRandomValues(new Uint8Array(32)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  ))

const sign = (key: CryptoKey, text: string) =>
  Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(text))).pipe(
    Effect.map((mac) => new Uint8Array(mac)),
  )

/** Whether two secrets match, compared through their MACs so the time taken says nothing. */
const sameSecret = Effect.fn(function* (a: string, b: string) {
  const key = yield* Effect.promise(hmacKey)
  const [x, y] = [yield* sign(key, a), yield* sign(key, b)]
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!
  return diff === 0
})

/** The `Authorization: Bearer` token a request carries (scripts, agents). */
const bearerOf = (headers: Headers.Headers): Option.Option<string> =>
  Option.flatMap(Headers.get(headers, "authorization"), (value) =>
    value.startsWith("Bearer ") ? Option.some(value.slice("Bearer ".length)) : Option.none(),
  )

/** A climber: the actor a Better Auth session stands for. */
type Climber = Extract<Actor, { _tag: "Climber" }>

/** The climber an account's user id names: the account's id is its `ClimberId`. */
const climberFor = (userId: string): Climber => ({ _tag: "Climber", climberId: ClimberId.make(userId) })

/** The Better Auth session a request's cookie names, or null. A failed lookup is a defect, not a signed-out user. */
const sessionOf = (auth: Auth["Service"], headers: Headers.Headers) =>
  auth.getSession(new globalThis.Headers(Object.entries(headers))).pipe(
    Effect.orDie,
    Effect.provide(RuntimeContext.phantom),
  )

/**
 * The climber a request's Better Auth session names, if it carries one. Only a
 * session counts: the agent token is not one, so the factory never passes.
 * For routes outside the Api, such as `/api/feedback`.
 */
export const climberOf = Effect.fn(function* (headers: Headers.Headers) {
  const session = yield* sessionOf(yield* Auth, headers)
  return Option.map(Option.fromNullishOr(session), ({ user }) => climberFor(user.id))
})

/**
 * The {@link SignedIn} middleware: provides the request's actor, or fails with
 * Unauthorized. A Bearer that matches the agent token acts as
 * {@link FACTORY_AGENT}. Otherwise Better Auth's session names the climber,
 * whose id is the account's user id. The verdict holds until the session
 * expires, so a live read left open is judged again then.
 */
export const SignedInLive = Layer.effect(
  SignedIn,
  Effect.gen(function* () {
    const auth = yield* Auth
    const agentToken = Redacted.value(yield* AgentToken)
    return (effect, { headers }) =>
      Effect.gen(function* () {
        const bearer = bearerOf(headers)
        if (Option.isSome(bearer) && (yield* sameSecret(bearer.value, agentToken))) {
          return yield* Effect.provideService(effect, CurrentActor, FACTORY_AGENT)
        }
        const session = yield* sessionOf(auth, headers)
        if (session === null) return yield* new Unauthorized()
        yield* Domain.setExpiry(session.session.expiresAt)
        return yield* Effect.provideService(effect, CurrentActor, climberFor(session.user.id))
      }).pipe(Effect.provide(RuntimeContext.phantom))
  }),
)
