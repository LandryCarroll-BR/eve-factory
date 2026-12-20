// Composition root for all infrastructure. See https://alchemy.run/project-structure/file-layout
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import ClimbingWorker from "@climb/server/ClimbingWorker"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

/** The Cloudflare account that hosts Climb Log and its Alchemy state. Not a secret. */
const CLOUDFLARE_ACCOUNT_ID = "1a0fe1d152f32c8a32acb313fe87c726"

export default Alchemy.Stack(
  "eve-factory",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), DomainCloudflare.providers()),
    // `prod` keeps its state in the account's Cloudflare state store (the
    // `alchemy-state-store` Worker), so this machine and the deploy workflow
    // share it. The account is pinned so a login against another account can't
    // read or create a store there. Every other stage (`alchemy dev`, and the
    // factory's `verify` plan, which has no Cloudflare credentials) stays in
    // local state in .alchemy/ (gitignored).
    state: Layer.unwrap(
      Effect.map(Alchemy.Stage, (stage) =>
        stage === "prod" ? Cloudflare.state({ accountId: CLOUDFLARE_ACCOUNT_ID }) : Alchemy.localState(),
      ),
    ),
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
