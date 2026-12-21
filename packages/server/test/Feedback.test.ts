import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import type { FactoryIntakeConfig } from "../src/Feedback.ts"
import { AGENT_TOKEN, postJson, served, signUp } from "./Served.ts"

const INTAKE_TOKEN = "an-intake-token-an-intake-token-an-intake"
const INTAKE: FactoryIntakeConfig = { url: "https://factory.test/eve/v1/feedback", token: Redacted.make(INTAKE_TOKEN) }

interface Sent {
  readonly url: string
  readonly authorization: string | null
  readonly body: unknown
}

/**
 * The Worker's routes with `/api/feedback` sending to `intake`. `factory`
 * stands in for the factory's intake route, and every request it receives is
 * pushed to `sent`.
 */
const servedWith = (
  intake: Option.Option<FactoryIntakeConfig>,
  factory: (request: Request) => Response = () => Response.json({ number: 42, url: "https://github.com/x/y/issues/42" }, { status: 201 }),
) => {
  const sent: Array<Sent> = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    sent.push({ url: request.url, authorization: request.headers.get("authorization"), body: await request.json() })
    return factory(request)
  }) as typeof globalThis.fetch
  return { layer: served({ intake, fetch }), sent }
}

const feedback = (body: unknown, headers: Record<string, string> = {}) => postJson("/api/feedback", body, headers)

it.live("sends a climber's feedback to the factory and returns the issue", () => {
  const { layer, sent } = servedWith(Option.some(INTAKE))
  return Effect.gen(function* () {
    const { cookie } = yield* signUp("Sam")
    const response = yield* feedback({ text: "  Add rest timers  ", tab: "Log" }, { cookie })
    expect(response.status).toBe(201)
    expect(yield* response.json).toEqual({ number: 42, url: "https://github.com/x/y/issues/42" })
    expect(sent).toEqual([
      { url: INTAKE.url, authorization: `Bearer ${INTAKE_TOKEN}`, body: { text: "Add rest timers", tab: "Log" } },
    ])
  }).pipe(Effect.provide(layer), Effect.scoped)
})

it.live("refuses a request without a climber session", () => {
  const { layer, sent } = servedWith(Option.some(INTAKE))
  return Effect.gen(function* () {
    expect((yield* feedback({ text: "hi" })).status).toBe(401)
    // The agent token acts as the factory on the Api, but it is no climber.
    expect((yield* feedback({ text: "hi" }, { authorization: `Bearer ${AGENT_TOKEN}` })).status).toBe(401)
    expect(sent).toEqual([])
  }).pipe(Effect.provide(layer), Effect.scoped)
})

it.live("answers 503 when feedback isn't set up", () => {
  const { layer } = servedWith(Option.none())
  return Effect.gen(function* () {
    const { cookie } = yield* signUp("Sam")
    expect((yield* feedback({ text: "hi" }, { cookie })).status).toBe(503)
  }).pipe(Effect.provide(layer), Effect.scoped)
})

it.live("refuses empty, too long or malformed feedback", () => {
  const { layer, sent } = servedWith(Option.some(INTAKE))
  return Effect.gen(function* () {
    const { cookie } = yield* signUp("Sam")
    for (const body of [{ text: "   " }, { text: "x".repeat(2001) }, { text: "hi", tab: "Settings" }, { message: "hi" }]) {
      expect((yield* feedback(body, { cookie })).status).toBe(400)
    }
    expect(sent).toEqual([])
  }).pipe(Effect.provide(layer), Effect.scoped)
})

it.live("answers 502 when the factory can't file it", () => {
  const { layer } = servedWith(Option.some(INTAKE), () => Response.json({ error: "nope" }, { status: 502 }))
  return Effect.gen(function* () {
    const { cookie } = yield* signUp("Sam")
    expect((yield* feedback({ text: "hi" }, { cookie })).status).toBe(502)
  }).pipe(Effect.provide(layer), Effect.scoped)
})
