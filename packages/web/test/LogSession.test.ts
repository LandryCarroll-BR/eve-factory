import * as Domain from "@alchemy.run/domain"
import { climber } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SignedIn } from "@climb/domain/SignedIn.middleware"
import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Component } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { ClimbingUI } from "../src/Climbing.ts"
import { LogSession } from "../src/LogSession.ts"

/** The whole model in memory, with every call signed in as the climber. */
const Client = ClimberApi.layerClientInProcess.pipe(
  Layer.provide(
    Layer.merge(
      Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory)),
      Layer.succeed(SignedIn, (effect) => Effect.provideService(effect, CurrentActor, climber("me"))),
    ),
  ),
)

const sessionId = ClimbSessionId.make("s-1")

it.live("logs a problem, and the session list shows it", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId: ClimberId.make("me"), plannedWorkout: null })
    const play = yield* HtmlPlay.make(
      LogSession.pipe(
        Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client)))),
      ),
      { sessionId, seed: "test" },
    )
    yield* play.click(HtmlLocator.role("button", { name: "V5" }))
    yield* play.click(HtmlLocator.role("button", { name: "More attempts" }))
    yield* play.click(HtmlLocator.role("button", { name: "More attempts" }))
    yield* play.click(HtmlLocator.role("button", { name: "Crimp" }))
    yield* play.click(HtmlLocator.role("button", { name: "Log V5 sent" }))
    yield* play.expect(HtmlLocator.role("list", { name: "Logged problems" })).toHaveText(/V5\s*Sent\s*3 tries · Crimp/)
    // Ready for the next problem: same grade, back to a flash.
    yield* play.expect(HtmlLocator.role("button", { name: "Log V5 flash" })).toHaveText("Log V5 flash")
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Client, TestHost.layer()))),
)
