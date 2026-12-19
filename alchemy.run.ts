// Composition root for all infrastructure. See https://alchemy.run/project-structure/file-layout
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"

export default Alchemy.Stack(
  "eve-factory",
  {
    providers: Cloudflare.providers(),
    // Local state in .alchemy/ (gitignored). Switch to Cloudflare.state() once a shared backend is chosen.
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    // No resources yet: yield Cloudflare resources (src/*.ts, one per file) here.
    return {}
  }),
)
