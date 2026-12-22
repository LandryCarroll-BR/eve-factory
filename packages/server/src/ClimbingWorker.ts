import { CloudflareD1 } from "@alchemy.run/better-auth/CloudflareD1"
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpRouter from "effect/http/HttpRouter"
import { HttpServerRequest } from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import { Auth, AuthLive } from "./Auth.ts"
import { ClimbingMcp } from "./ClimbingMcp.ts"
import { AuthDb } from "./Database.ts"
import { FactoryIntake, FactoryIntakeLive, feedbackRoute } from "./Feedback.ts"
import { AgentTokenLive, SignedInLive } from "./Session.ts"
import { R2VideoStore, VideoStore, videosRoute } from "./Videos.ts"

/**
 * Everything the Worker serves: the SignedIn middleware, Better Auth on the
 * stage's D1 database, and the Climbing model hosted on Durable Objects. Climb
 * videos live in the stage's R2 bucket (Videos.ts). Swap
 * `DomainCloudflare.layerDurableObjects()` for `Domain.InMemory` and nothing
 * else changes.
 */
const ClimbingLive = SignedInLive.pipe(
  Layer.provideMerge(Layer.mergeAll(AuthLive, AgentTokenLive, FactoryIntakeLive)),
  Layer.provideMerge(Climbing.layer(ClimbingHandlers)),
  Layer.provide(Layer.mergeAll(DomainCloudflare.layerDurableObjects(), CloudflareD1(AuthDb))),
)

export default class ClimbingWorker extends Cloudflare.Worker<ClimbingWorker>()(
  "ClimbingWorker",
  // Better Auth needs Node's APIs.
  { main: import.meta.url, compatibility: { flags: ["nodejs_compat"] } },
  Effect.gen(function* () {
    const api = yield* ClimberApi
    const auth = yield* Auth
    const intake = yield* FactoryIntake
    const videos = yield* R2VideoStore
    // The Api's reads over MCP, for the software factory (ClimbingMcp.ts).
    const mcp = yield* HttpRouter.toHttpEffect(ClimbingMcp).pipe(Effect.orDie)
    return {
      // The app reaches /api through its own Worker, on its own origin, so Better
      // Auth's session cookie needs no cross-origin allowances.
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest
        const path = new URL(request.url, "http://localhost").pathname
        // Sign-up, sign-in, sign-out and the session, from Better Auth.
        if (path === "/api/auth" || path.startsWith("/api/auth/")) return yield* auth.fetch
        // In-app feedback, sent on to the software factory (Feedback.ts).
        if (path === "/api/feedback") {
          return yield* feedbackRoute.pipe(
            Effect.provideService(Auth, auth),
            Effect.provideService(FactoryIntake, intake),
            Effect.provide(FetchHttpClient.layer),
          )
        }
        // Climb videos, stored in R2 (Videos.ts).
        if (path === "/api/videos" || path.startsWith("/api/videos/")) {
          return yield* videosRoute.pipe(Effect.provideService(Auth, auth), Effect.provideService(VideoStore, videos))
        }
        if (path.startsWith("/api")) return yield* api.fetch
        if (path === "/mcp") return yield* mcp
        return HttpServerResponse.text("Not Found", { status: 404 })
      }),
    }
  }).pipe(Effect.provide(Layer.merge(ClimbingLive, Cloudflare.R2.ReadWriteBucketBinding))),
) {}
