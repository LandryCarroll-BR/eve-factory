import * as Domain from "@alchemy.run/domain"
import { describe, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Factory } from "../src/domain/Factory.model.ts"

describe("Factory (placeholder model)", () => {
  // Smoke test: the model's layer builds on the in-memory platform. Fails if it can't.
  it.effect("hosts in memory", () =>
    Layer.build(Factory.layer(Layer.empty).pipe(Layer.provide(Domain.InMemory))).pipe(Effect.asVoid),
  )
})
