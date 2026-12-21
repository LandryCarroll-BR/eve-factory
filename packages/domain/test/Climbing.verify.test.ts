import * as Verify from "@alchemy.run/domain/Verify"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import { ClimberApi } from "../src/ClimberApi.api.ts"
import { Climbing } from "../src/Climbing.model.ts"
import { ClimbSession } from "../src/ClimbSession/ClimbSession.aggregate.ts"
import { cycleWeeks, revisedWeeks } from "../src/Training/Periodization.ts"
import { TrainingPlan } from "../src/Training/TrainingPlan.aggregate.ts"

/**
 * Builds lists whose length the prover cannot read (`Array.from` of a length
 * from the settings). It is pure, so the prover takes its result as any value
 * the schema allows.
 */
const opaque = [cycleWeeks, revisedWeeks]

it.effect("a climb session keeps its rules", () =>
  Verify.aggregate(ClimbSession, { lock: "./Climbing.lock.json" }).pipe(Effect.provide(NodeServices.layer)),
)

it.effect("a training plan keeps its rules", () =>
  Verify.aggregate(TrainingPlan, {
    opaque,
    depth: 2,
    // Every pair of the six commands: more than the default budget.
    budget: 400_000,
    lock: "./Climbing.lock.json",
    require: { proved: ["CycleLengthInRange", "CycleEndsWhenItsWeeksDo", "CyclesOnlyMoveForward"] },
  }).pipe(Effect.provide(NodeServices.layer)),
  300_000,
)

it.effect(
  "Climbing keeps its promises",
  () =>
    Verify.model(Climbing, {
      apis: [ClimberApi],
      // Every pair of commands through the Api, six of them on the plan: more than the default budget.
      budget: 1_200_000,
      // No `story` yet: in @alchemy.run/domain 2.0.0-beta.88, a sequence whose steps all
      // run at one time other than the story's default start (2026-01-01) is replayed
      // without a `clock` step, so StartsTooEarly refuses it on the real model. Pass
      // `story: Story.make(Climbing, { layer: ClimbingHandlers })` once that is fixed.
      lock: "./Climbing.lock.json",
      opaque,
      // CycleRollover schedules EndCycle at a calendar day (`at`), and the explorer
      // follows only delays the code writes (`after`). The stories cover the rollover;
      // StartsTooEarly keeps every scheduled end in the future.
      allow: { skipped: ["CycleRollover"] },
      require: {
        proved: [
          "TrainingPlan.CycleLengthInRange",
          "TrainingPlan.CycleEndsWhenItsWeeksDo",
          "TrainingPlan.CyclesOnlyMoveForward",
        ],
      },
    }).pipe(Effect.provide(NodeServices.layer)),
  600_000,
)
