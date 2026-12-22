import { BetterAuth, Memory } from "@alchemy.run/better-auth"
import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import { expect } from "@effect/vitest"
import { RuntimeContext } from "alchemy"
import * as Effect from "effect/Effect"
import * as Cookies from "effect/http/Cookies"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpServer from "effect/http/HttpServer"
import { HttpServerRequest } from "effect/http/HttpServerRequest"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import { Auth } from "../src/Auth.ts"
import { FactoryIntake, type FactoryIntakeConfig, feedbackRoute } from "../src/Feedback.ts"
import { AgentToken, SignedInLive } from "../src/Session.ts"
import { VideoStore, VideoStoreMemory, videosRoute } from "../src/Videos.ts"

export const AGENT_TOKEN = "an-agent-token-an-agent-token-an-agent-token"

/** The same Better Auth the Worker runs, over an in-memory database, at the test server's origin. */
const AuthTest = Layer.effect(
  Auth,
  Effect.gen(function* () {
    const { address } = yield* HttpServer.HttpServer
    return yield* BetterAuth({
      basePath: "/api/auth",
      baseURL: `http://127.0.0.1:${(address as { port: number }).port}`,
      secret: "a-test-secret-a-test-secret-a-test-secret",
      emailAndPassword: { enabled: true },
    })
  }).pipe(Effect.provide(Layer.merge(Memory(), RuntimeContext.phantom))),
)

/** Where `/api/feedback` sends feedback: the factory's intake, and the fetch that stands in for it. */
export interface FeedbackSetup {
  readonly intake: Option.Option<FactoryIntakeConfig>
  readonly fetch: typeof globalThis.fetch
}

const noFeedback: FeedbackSetup = {
  intake: Option.none(),
  fetch: (() => Promise.reject(new Error("no factory in this test"))) as unknown as typeof globalThis.fetch,
}

/**
 * The Climbing Worker's routes on a real HTTP server, as it routes them:
 * Better Auth under `/api/auth`, feedback at `/api/feedback`, videos under
 * `/api/videos` (in memory), and the ClimberApi under `/api`, on the in-memory
 * model. Its HttpClient reaches
 * the server.
 */
export const served = (feedback: FeedbackSetup = noFeedback) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const auth = yield* Auth
      const api = yield* ClimberApi
      const videos = yield* VideoStore
      const factory = FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, feedback.fetch)))
      return HttpServer.serve()(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest
          const path = new URL(request.url, "http://localhost").pathname
          if (path === "/api/auth" || path.startsWith("/api/auth/")) return yield* auth.fetch
          if (path === "/api/feedback") {
            return yield* feedbackRoute.pipe(
              Effect.provideService(Auth, auth),
              Effect.provideService(FactoryIntake, feedback.intake),
              Effect.provide(factory),
            )
          }
          if (path === "/api/videos" || path.startsWith("/api/videos/")) {
            return yield* videosRoute.pipe(Effect.provideService(Auth, auth), Effect.provideService(VideoStore, videos))
          }
          return yield* api.fetch
        }).pipe(Effect.provide(RuntimeContext.phantom)),
      )
    }),
  ).pipe(
    Layer.provideMerge(
      SignedInLive.pipe(
        Layer.provideMerge(AuthTest),
        Layer.provideMerge(Layer.succeed(AgentToken, Redacted.make(AGENT_TOKEN))),
        Layer.provideMerge(Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory))),
      ),
    ),
    Layer.provideMerge(VideoStoreMemory),
    Layer.provideMerge(NodeHttpServer.layerTest),
  )

/** POST JSON to the test server. */
export const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    client.execute(
      HttpClientRequest.post(path).pipe(HttpClientRequest.setHeaders(headers), HttpClientRequest.bodyJsonUnsafe(body)),
    ),
  )

/** Create an account the way the app does, and return its session cookie and its climber id. */
export const signUp = Effect.fn(function* (name: string) {
  const email = `${name.toLowerCase()}@climb.test`
  const response = yield* postJson("/api/auth/sign-up/email", { name, email, password: "a-good-password" })
  expect(response.status).toBe(200)
  const { user } = (yield* response.json) as { user: { id: string } }
  return { cookie: Cookies.toCookieHeader(response.cookies), climberId: ClimberId.make(user.id) }
})

/** A ClimberApi client over HTTP whose calls carry `cookie`, as a browser's do. */
export const apiAs = (cookie: string) =>
  ClimberApi.client.pipe(
    Effect.provide(
      Domain.protocolHttp("").pipe(
        Layer.provide(
          Layer.effect(
            HttpClient.HttpClient,
            Effect.map(HttpClient.HttpClient, HttpClient.mapRequest(HttpClientRequest.setHeader("cookie", cookie))),
          ),
        ),
      ),
    ),
  )
