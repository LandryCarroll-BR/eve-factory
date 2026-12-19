import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { CurrentActor } from "../CurrentActor.context.ts"
import { allows } from "../mayActFor.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { AdjustNextCycle, NextCycleAdjusted } from "./AdjustNextCycle.command.ts"
import { CycleLengthOutOfRange } from "./CycleLengthOutOfRange.rejection.ts"
import { CyclePlanned } from "./CyclePlanned.event.ts"
import { CycleEnded, EndCycle } from "./EndCycle.command.ts"
import { NoActivePlan } from "./NoActivePlan.rejection.ts"
import {
  Cycle,
  CycleSettings,
  DEFAULT_WEEKS,
  generateCycle,
  MAX_CYCLE_WEEKS,
  MIN_CYCLE_WEEKS,
  type PhaseWeeks,
  totalWeeks,
} from "./Periodization.ts"
import { PlanAlreadyActive, StartTrainingPlan } from "./StartTrainingPlan.command.ts"
import { StopTrainingPlan, TrainingPlanStopped } from "./StopTrainingPlan.command.ts"

const Active = Schema.TaggedStruct("Active", {
  current: Cycle,
  /** What the next cycle is generated from. */
  next: CycleSettings,
})

const TrainingPlanState = Schema.Union([
  Schema.TaggedStruct("NoPlan", {}),
  Active,
  Schema.TaggedStruct("Stopped", { lastCycle: Schema.Int }),
])
type TrainingPlanState = typeof TrainingPlanState.Type

/** The cycle length rejection, or `null` when the weeks add up to 3-4 months. */
const lengthProblem = (weeks: PhaseWeeks): CycleLengthOutOfRange | null => {
  const total = totalWeeks(weeks)
  return total < MIN_CYCLE_WEEKS || total > MAX_CYCLE_WEEKS
    ? new CycleLengthOutOfRange({ totalWeeks: total, min: MIN_CYCLE_WEEKS, max: MAX_CYCLE_WEEKS })
    : null
}

const mayPlanFor = Effect.fn(function* (climberId: ClimberId) {
  if (!allows(yield* CurrentActor, climberId)) return yield* new NotYours()
})

/**
 * A climber's periodized training, keyed by the climber. One cycle runs at a
 * time; when it ends, the next starts with the settings adjusted for it.
 */
export class TrainingPlan extends Domain.Aggregate("TrainingPlan", {
  id: ClimberId,
  state: TrainingPlanState,
  initial: { _tag: "NoPlan" },
  invariants: {
    CycleLengthInRange: (s) =>
      s._tag !== "Active" ||
      (s.current.weeks.length >= MIN_CYCLE_WEEKS && s.current.weeks.length <= MAX_CYCLE_WEEKS),
  },
  commands: [StartTrainingPlan, AdjustNextCycle, StopTrainingPlan, EndCycle],
  keyOf: (command) => command.climberId,
  decide: {
    StartTrainingPlan: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      if (s._tag === "Active") return yield* new PlanAlreadyActive()
      const settings = {
        baselineGrade: cmd.baselineGrade,
        sessionsPerWeek: cmd.sessionsPerWeek,
        weeks: cmd.weeks ?? DEFAULT_WEEKS,
      }
      const tooLong = lengthProblem(settings.weeks)
      if (tooLong) return yield* tooLong
      const number = s._tag === "Stopped" ? s.lastCycle + 1 : 1
      return [
        new CyclePlanned({
          climberId: cmd.climberId,
          cycle: generateCycle(number, cmd.startsOn, settings),
        }),
      ]
    }),

    AdjustNextCycle: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      if (s._tag !== "Active") return yield* new NoActivePlan()
      const settings = {
        baselineGrade: cmd.baselineGrade ?? s.next.baselineGrade,
        sessionsPerWeek: cmd.sessionsPerWeek ?? s.next.sessionsPerWeek,
        weeks: cmd.weeks ?? s.next.weeks,
      }
      const tooLong = lengthProblem(settings.weeks)
      if (tooLong) return yield* tooLong
      return [new NextCycleAdjusted({ settings })]
    }),

    StopTrainingPlan: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      return s._tag === "Active" ? [new TrainingPlanStopped()] : []
    }),

    EndCycle: (s, cmd) =>
      s._tag === "Active" && s.current.number === cmd.cycleNumber
        ? [
            new CycleEnded({ cycleNumber: cmd.cycleNumber }),
            new CyclePlanned({
              climberId: cmd.climberId,
              cycle: generateCycle(cmd.cycleNumber + 1, s.current.endsOn, s.next),
            }),
          ]
        : [],
  },
  evolve: {
    CyclePlanned: (_, e) => ({ _tag: "Active" as const, current: e.cycle, next: e.cycle.settings }),
    NextCycleAdjusted: (s, e) => (s._tag === "Active" ? { ...s, next: e.settings } : s),
    TrainingPlanStopped: (s) =>
      s._tag === "Active" ? { _tag: "Stopped" as const, lastCycle: s.current.number } : s,
    // The CyclePlanned recorded with it replaces the current cycle.
    CycleEnded: (s) => s,
  },
}) {}
