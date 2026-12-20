import * as Domain from "@alchemy.run/domain"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import { CyclePlanned } from "./CyclePlanned.event.ts"
import { EndCycle } from "./EndCycle.command.ts"
import { dayStartMillis } from "./Periodization.ts"
import { CycleRevised } from "./ReviseCurrentCycle.command.ts"
import { TrainingPlan } from "./TrainingPlan.aggregate.ts"

/**
 * Whenever a cycle is planned, end it on its last day. `EndCycle` plans the
 * next cycle, which this policy schedules in turn: that is the repeat. The id
 * names the cycle, so a redelivered event re-arms the same command, and a
 * revision that moves the cycle's end replaces the pending one.
 */
export class CycleRollover extends Domain.Policy("CycleRollover", {
  from: TrainingPlan,
  on: [CyclePlanned, CycleRevised],
}) {}

export const CycleRolloverLive = CycleRollover.toLayer(
  Effect.gen(function* () {
    const plans = yield* TrainingPlan
    return Effect.fn(function* ({ event }) {
      yield* plans.schedule(
        new EndCycle({ climberId: event.climberId, cycleNumber: event.cycle.number, endsOn: event.cycle.endsOn }),
        {
          at: DateTime.makeUnsafe(dayStartMillis(event.cycle.endsOn)),
          commandId: `end-cycle:${event.cycle.number}`,
        },
      )
    })
  }),
)
