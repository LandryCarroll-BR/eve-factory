// Composition root for all infrastructure. See https://alchemy.run/project-structure/file-layout
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import ClimbingWorker from "@climb/server/ClimbingWorker"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export default Alchemy.Stack(
  "eve-factory",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), DomainCloudflare.providers()),
    // Local state in .alchemy/ (gitignored). Switch to Cloudflare.state() once a shared backend is chosen.
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    // The Climbing model on Durable Objects, with the Api at /api.
    const climbing = yield* ClimbingWorker
    // The Effect UI app, built with Vite. Its Worker serves the build and
    // forwards /api to the Climbing Worker, so the app and the Api share one origin.
    const app = yield* Cloudflare.Website.EffectUI("ClimbingApp", {
      rootDir: "packages/web",
      main: "src/worker.ts",
      env: { CLIMBING: climbing },
      assets: { runWorkerFirst: ["/api", "/api/*"] },
    })
    return { api: climbing.url.as<string>(), app: app.url.as<string>() }
  }),
)
