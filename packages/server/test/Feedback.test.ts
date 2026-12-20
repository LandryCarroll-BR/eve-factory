import { climber } from "@climb/domain/Actor"
import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpEffect from "effect/http/HttpEffect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import { FactoryIntake, type FactoryIntakeConfig, feedbackRoute } from "../src/Feedback.ts"
import { SessionKey, signSession } from "../src/Session.ts"

const SESSION_KEY = Layer.succeed(SessionKey, Effect.succeed(Redacted.make("a-test-session-key-a-test-session-key")))
const INTAKE_TOKEN = "an-intake-token-an-intake-token-an-intake"
const INTAKE: FactoryIntakeConfig = { url: "https://factory.test/eve/v1/feedback", token: Redacted.make(INTAKE_TOKEN) }

interface Sent {
  readonly url: string
  readonly authorization: string | null
  readonly body: unknown
}

/**
 * The route as a web handler. `factory` stands in for the factory's intake
 * route, and every request it receives is pushed to `sent`.
 */
const handlerWith = (
  intake: Option.Option<FactoryIntakeConfig>,
  factory: (request: Request) => Response = () => Response.json({ number: 42, url: "https://github.com/x/y/issues/42" }, { status: 201 }),
) => {
  const sent: Array<Sent> = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    sent.push({ url: request.url, authorization: request.headers.get("authorization"), body: await request.json() })
    return factory(request)
  }) as typeof globalThis.fetch
  const route = feedbackRoute.pipe(
    Effect.provide(
      Layer.mergeAll(
        SESSION_KEY,
        Layer.succeed(FactoryIntake, intake),
        FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
      ),
    ),
  )
  return { handler: HttpEffect.toWebHandler(route), sent }
}

const cookieFor = (actor: Parameters<typeof signSession>[0]) =>
  signSession(actor).pipe(
    Effect.provide(SESSION_KEY),
    Effect.map((token) => `climb_session=${token}`),
  )

const post = (body: unknown, headers: Record<string, string>) =>
  new Request("http://climb.test/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

it.live("sends a climber's feedback to the factory and returns the issue", () =>
  Effect.gen(function* () {
    const { handler, sent } = handlerWith(Option.some(INTAKE))
    const cookie = yield* cookieFor(climber("me"))
    const response = yield* Effect.promise(() => handler(post({ text: "  Add rest timers  ", tab: "Log" }, { cookie })))
    expect(response.status).toBe(201)
    expect(yield* Effect.promise(() => response.json())).toEqual({ number: 42, url: "https://github.com/x/y/issues/42" })
    expect(sent).toEqual([
      { url: INTAKE.url, authorization: `Bearer ${INTAKE_TOKEN}`, body: { text: "Add rest timers", tab: "Log" } },
    ])
  }),
)

it.live("refuses a request without a climber session", () =>
  Effect.gen(function* () {
    const { handler, sent } = handlerWith(Option.some(INTAKE))
    const anonymous = yield* Effect.promise(() => handler(post({ text: "hi" }, {})))
    expect(anonymous.status).toBe(401)
    // A Bearer that isn't a session, such as the agent token, is no climber either.
    const bearer = yield* Effect.promise(() => handler(post({ text: "hi" }, { authorization: "Bearer an-agent-token" })))
    expect(bearer.status).toBe(401)
    expect(sent).toEqual([])
  }),
)

it.live("refuses a session that isn't a climber's", () =>
  Effect.gen(function* () {
    const { handler, sent } = handlerWith(Option.some(INTAKE))
    const cookie = yield* cookieFor({ _tag: "Agent", agentId: "climb-factory" })
    const response = yield* Effect.promise(() => handler(post({ text: "hi" }, { cookie })))
    expect(response.status).toBe(401)
    expect(sent).toEqual([])
  }),
)

it.live("answers 503 when feedback isn't set up", () =>
  Effect.gen(function* () {
    const { handler } = handlerWith(Option.none())
    const cookie = yield* cookieFor(climber("me"))
    const response = yield* Effect.promise(() => handler(post({ text: "hi" }, { cookie })))
    expect(response.status).toBe(503)
  }),
)

it.live("refuses empty, too long or malformed feedback", () =>
  Effect.gen(function* () {
    const { handler, sent } = handlerWith(Option.some(INTAKE))
    const cookie = yield* cookieFor(climber("me"))
    for (const body of [{ text: "   " }, { text: "x".repeat(2001) }, { text: "hi", tab: "Settings" }, { message: "hi" }]) {
      const response = yield* Effect.promise(() => handler(post(body, { cookie })))
      expect(response.status).toBe(400)
    }
    expect(sent).toEqual([])
  }),
)

it.live("answers 502 when the factory can't file it", () =>
  Effect.gen(function* () {
    const { handler } = handlerWith(Option.some(INTAKE), () => Response.json({ error: "nope" }, { status: 502 }))
    const cookie = yield* cookieFor(climber("me"))
    const response = yield* Effect.promise(() => handler(post({ text: "hi" }, { cookie })))
    expect(response.status).toBe(502)
  }),
)
