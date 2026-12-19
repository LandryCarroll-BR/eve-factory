import * as Domain from "@alchemy.run/domain"
import { Actor, climber } from "@climb/domain/Actor"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SESSION_COOKIE, SignedIn, Unauthorized } from "@climb/domain/SignedIn.middleware"
import * as Alchemy from "alchemy"
import * as Clock from "effect/Clock"
import * as Config from "effect/Config"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Base64Url from "effect/encoding/Base64Url"
import * as Cookies from "effect/http/Cookies"
import * as Headers from "effect/http/Headers"
import { HttpServerRequest } from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

/** How long a session lasts. */
const SESSION_DAYS = 30

/**
 * The one climber this deployment serves. Accounts come later: replace the
 * passphrase check in {@link sessionRoute} with a real sign-in (such as
 * better-auth) that names the climber, and nothing else changes.
 */
export const OWNER = climber("me")

/** The key that signs sessions: the same for every request to this stage. */
export class SessionKey extends Context.Service<SessionKey, Effect.Effect<Redacted.Redacted<string>>>()(
  "Climbing/SessionKey",
) {}

/** A random key, made once when the stage is first deployed and kept in its state. */
export const SessionKeyLive = Layer.effect(
  SessionKey,
  Effect.gen(function* () {
    const key = yield* Alchemy.Random("SessionKey")
    return yield* key.text
  }),
)

/** What signs the climber in. */
export class Passphrase extends Context.Service<Passphrase, Redacted.Redacted<string>>()(
  "Climbing/Passphrase",
) {}

/** Read from `APP_PASSPHRASE` at deploy time, and bound to the Worker as a secret. */
export const PassphraseLive = Layer.effect(Passphrase, Config.Redacted("APP_PASSPHRASE"))

const encoder = new TextEncoder()

const hmacKey = Effect.fn(function* () {
  const secret = Redacted.value(yield* yield* SessionKey)
  return yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]),
  )
})

const sign = Effect.fn(function* (text: string) {
  const key = yield* hmacKey()
  return new Uint8Array(yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(text))))
})

/** Whether two passphrases match, compared through their MACs so the time taken says nothing. */
const samePassphrase = Effect.fn(function* (a: string, b: string) {
  const [x, y] = [yield* sign(a), yield* sign(b)]
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!
  return diff === 0
})

/** What a session token says: who, and until when. */
const Claims = Schema.fromJsonString(Schema.Struct({ actor: Actor, expires: Schema.Finite }))

/** A session token for `actor`: its claims and their HMAC, so no one without the key can make one. */
export const signSession = Effect.fn(function* (actor: Actor) {
  const expires = (yield* Clock.currentTimeMillis) + SESSION_DAYS * 24 * 60 * 60 * 1000
  const json = yield* Schema.encodeEffect(Claims)({ actor, expires }).pipe(Effect.orDie)
  const claims = Base64Url.encode(json)
  return `${claims}.${Base64Url.encode(yield* sign(claims))}`
})

/** What a token says, if its signature checks out and it hasn't expired. */
const verifySession = Effect.fn(function* (token: string) {
  const [claims, mac, ...rest] = token.split(".")
  if (!claims || !mac || rest.length > 0) return Option.none<typeof Claims.Type>()
  const signature = Base64Url.decode(mac)
  if (Result.isFailure(signature)) return Option.none<typeof Claims.Type>()
  const key = yield* hmacKey()
  // `verify` compares in constant time.
  const valid = yield* Effect.promise(() =>
    crypto.subtle.verify("HMAC", key, new Uint8Array(signature.success), encoder.encode(claims)),
  )
  const json = Base64Url.decodeString(claims)
  if (!valid || Result.isFailure(json)) return Option.none<typeof Claims.Type>()
  const decoded = yield* Schema.decodeEffect(Claims)(json.success).pipe(Effect.option)
  const now = yield* Clock.currentTimeMillis
  return Option.filter(decoded, (c) => c.expires > now)
})

/** The token a request carries: its session cookie (browsers), or `Authorization: Bearer` (scripts, agents). */
const tokenOf = (headers: Headers.Headers): Option.Option<string> =>
  Option.orElse(
    Option.flatMap(Headers.get(headers, "cookie"), (cookie) =>
      Option.fromNullishOr(Cookies.parseHeader(cookie)[SESSION_COOKIE]),
    ),
    () =>
      Option.flatMap(Headers.get(headers, "authorization"), (value) =>
        value.startsWith("Bearer ") ? Option.some(value.slice("Bearer ".length)) : Option.none(),
      ),
  )

/** The session a request carries, if it is valid. */
const sessionOf = Effect.fn(function* (headers: Headers.Headers) {
  const token = tokenOf(headers)
  return Option.isNone(token) ? Option.none<typeof Claims.Type>() : yield* verifySession(token.value)
})

/**
 * The {@link SignedIn} middleware: provides the request's actor, or fails with
 * Unauthorized. Its verdict holds until the session expires, so a live read
 * left open is judged again then.
 */
export const SignedInLive = Layer.effect(
  SignedIn,
  Effect.gen(function* () {
    const key = yield* SessionKey
    return Effect.fn(function* (effect, { headers }) {
      const session = yield* sessionOf(headers).pipe(Effect.provideService(SessionKey, key))
      if (Option.isNone(session)) return yield* new Unauthorized()
      yield* Domain.setExpiry(session.value.expires)
      return yield* Effect.provideService(effect, CurrentActor, session.value.actor)
    })
  }),
)

const SignIn = Schema.Struct({ passphrase: Schema.String })

/**
 * `/api/session`:
 * - `GET` answers 204 when the request carries a valid session, else 401.
 * - `POST { passphrase }` signs the climber in: it sets the signed session
 *   cookie and returns the same token for scripts to send as a Bearer token.
 * - `DELETE` signs out.
 *
 * `HttpOnly` keeps the cookie from scripts, and `SameSite=Strict` keeps it off
 * cross-site requests, WebSocket upgrades included.
 */
export const sessionRoute = Effect.gen(function* () {
  const request = yield* HttpServerRequest
  const options = { httpOnly: true, secure: true, sameSite: "strict", path: "/" } as const
  if (request.method === "GET") {
    const session = yield* sessionOf(request.headers)
    return HttpServerResponse.empty({ status: Option.isSome(session) ? 204 : 401 })
  }
  if (request.method === "DELETE") {
    return HttpServerResponse.empty({ status: 204 }).pipe(
      HttpServerResponse.setCookieUnsafe(SESSION_COOKIE, "", { ...options, maxAge: 0 }),
    )
  }
  if (request.method !== "POST") return HttpServerResponse.empty({ status: 405 })
  const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(SignIn)), Effect.option)
  if (Option.isNone(body)) return HttpServerResponse.text("Expected { passphrase }", { status: 400 })
  const expected = Redacted.value(yield* Passphrase)
  if (!(yield* samePassphrase(body.value.passphrase, expected))) {
    return HttpServerResponse.text("Wrong passphrase", { status: 401 })
  }
  const token = yield* signSession(OWNER)
  return yield* HttpServerResponse.json({ token }).pipe(
    Effect.map(
      HttpServerResponse.setCookieUnsafe(SESSION_COOKIE, token, { ...options, maxAge: `${SESSION_DAYS} days` }),
    ),
  )
})
