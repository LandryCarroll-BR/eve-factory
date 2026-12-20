import * as Domain from "@alchemy.run/domain"
import { climber } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { ProblemId } from "@climb/domain/ClimbSession/Problem"
import { dayAt } from "@climb/domain/Training/Periodization"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SignedIn } from "@climb/domain/SignedIn.middleware"
import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import { Component } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { App } from "../src/App.ts"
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

for (const finished of [false, true]) {
  it.live(`can cancel or confirm deletion of ${finished ? "a finished" : "an open"} session without a plan`, () =>
    Effect.gen(function* () {
      const client = yield* ClimberApi.Client
      const climberId = ClimberId.make("me")
      yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
      if (finished) yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
      const play = yield* HtmlPlay.make(
        App.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
        { climberId, seed: "test", today: "2027-01-05" },
      )
      const click = (name: string) => play.click(HtmlLocator.role("button", { name }))
      if (finished) yield* click("Progress")
      yield* click("Delete session")
      yield* click("Cancel")
      yield* click("Delete session")
      yield* click("Confirm delete")
      yield* play.expect(HtmlLocator.role("main")).toHaveText(finished ? /Finish a session to see/ : /Just log a session/)
      yield* play.expect(HtmlLocator.role("status")).toHaveText("Session deleted.")
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), FetchHttpClient.layer))),
  )
}

for (const grade of [null, "V10"] as const) {
  it.live(`shows ${grade ?? "—"} as the hardest send in Progress`, () =>
    Effect.gen(function* () {
      const client = yield* ClimberApi.Client
      const climberId = ClimberId.make("me")
      const now = new Date()
      yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V4", sessionsPerWeek: 3 })
      yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
      if (grade !== null) {
        yield* client.LogProblem({
          sessionId,
          problem: { problemId: ProblemId.make("p-1"), grade, attempts: 2, outcome: "Send", styles: [] },
        })
      }
      yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
      const play = yield* HtmlPlay.make(
        App.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
        { climberId, seed: "test", today: now.toISOString().slice(0, 10) },
      )
      yield* play.click(HtmlLocator.role("button", { name: "Progress" }))
      yield* play.expect(HtmlLocator.role("main")).toHaveText(grade === null ? /—\s*hardest/ : /V10\s*hardest/)
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), FetchHttpClient.layer))),
  )
}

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
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), FetchHttpClient.layer))),
)
