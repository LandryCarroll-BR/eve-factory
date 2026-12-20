import * as Domain from "@alchemy.run/domain"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { CurrentActor } from "../CurrentActor.context.ts"
import { allows } from "../mayActFor.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { AdjustNextCycle, NextCycleAdjusted } from "./AdjustNextCycle.command.ts"
import { ChangesPastWeeks } from "./ChangesPastWeeks.rejection.ts"
import { CycleLengthOutOfRange } from "./CycleLengthOutOfRange.rejection.ts"
import { CyclePlanned } from "./CyclePlanned.event.ts"
import { CycleEnded, EndCycle } from "./EndCycle.command.ts"
import { EndsInThePast } from "./EndsInThePast.rejection.ts"
import { NoActivePlan } from "./NoActivePlan.rejection.ts"
import {
  Cycle,
  cycleEnd,
  CycleSettings,
  dayAt,
  DEFAULT_WEEKS,
  generateCycle,
  LATEST_START,
  MAX_CYCLE_WEEKS,
  MAX_DAYS_BACK,
  MIN_CYCLE_WEEKS,
  pastWeeksChanged,
  type PhaseWeeks,
  revisedWeeks,
  totalWeeks,
  weekIndexOn,
} from "./Periodization.ts"
import { CycleRevised, ReviseCurrentCycle } from "./ReviseCurrentCycle.command.ts"
import { PlanAlreadyActive, StartTrainingPlan } from "./StartTrainingPlan.command.ts"
import { StartsTooEarly } from "./StartsTooEarly.rejection.ts"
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

/** Whether the weeks add up to 3-4 months. */
const inRange = (weeks: PhaseWeeks): boolean =>
  totalWeeks(weeks) >= MIN_CYCLE_WEEKS && totalWeeks(weeks) <= MAX_CYCLE_WEEKS

/** The cycle length rejection, or `null` when the weeks add up to 3-4 months. */
const lengthProblem = (weeks: PhaseWeeks): CycleLengthOutOfRange | null => {
  const total = totalWeeks(weeks)
  return total < MIN_CYCLE_WEEKS || total > MAX_CYCLE_WEEKS
    ? new CycleLengthOutOfRange({ totalWeeks: total, min: MIN_CYCLE_WEEKS, max: MAX_CYCLE_WEEKS })
    : null
}

/** The number of the latest cycle the plan has run, or 0 before the first. */
const cycleNumber = (s: TrainingPlanState): number =>
  s._tag === "Active" ? s.current.number : s._tag === "Stopped" ? s.lastCycle : 0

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
    /** The current cycle, and the one planned next, each last 3-4 months. */
    CycleLengthInRange: (s) =>
      s._tag !== "Active" || (inRange(s.current.settings.weeks) && inRange(s.next.weeks)),
    /** The current cycle ends the day after its last week, so its rollover matches its weeks. */
    CycleEndsWhenItsWeeksDo: (s) =>
      s._tag !== "Active" || s.current.endsOn === cycleEnd(s.current.startsOn, s.current.settings.weeks),
  },
  transitions: {
    /** Cycle numbers never repeat or go back, even when a stopped plan starts again. */
    CyclesOnlyMoveForward: ({ before, after }) => cycleNumber(after) >= cycleNumber(before),
  },
  commands: [StartTrainingPlan, AdjustNextCycle, ReviseCurrentCycle, StopTrainingPlan, EndCycle],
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
      const earliest = dayAt(yield* Clock.currentTimeMillis) - MAX_DAYS_BACK
      if (cmd.startsOn < earliest) return yield* new StartsTooEarly({ earliest })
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

    ReviseCurrentCycle: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      if (s._tag !== "Active") return yield* new NoActivePlan()
      const settings = { baselineGrade: cmd.baselineGrade, sessionsPerWeek: cmd.sessionsPerWeek, weeks: cmd.weeks }
      const tooLong = lengthProblem(settings.weeks)
      if (tooLong) return yield* tooLong
      const endsOn = cycleEnd(cmd.startsOn, settings.weeks)
      const today = dayAt(yield* Clock.currentTimeMillis)
      if (endsOn <= today) return yield* new EndsInThePast({ endsOn })
      const done = weekIndexOn(cmd.startsOn, today)
      const firstEditableWeek = pastWeeksChanged(s.current.settings.weeks, settings.weeks, done)
      if (firstEditableWeek !== null) return yield* new ChangesPastWeeks({ firstEditableWeek })
      // The new settings carry into the cycles after this one.
      return [
        new CycleRevised({
          climberId: cmd.climberId,
          cycle: {
            number: s.current.number,
            startsOn: cmd.startsOn,
            endsOn,
            settings,
            weeks: revisedWeeks(s.current, cmd.startsOn, settings, done),
          },
          next: settings,
        }),
      ]
    }),

    StopTrainingPlan: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      return s._tag === "Active" ? [new TrainingPlanStopped()] : []
    }),

    EndCycle: (s, cmd) =>
      s._tag !== "Active" ||
      s.current.number !== cmd.cycleNumber ||
      (cmd.endsOn !== undefined && cmd.endsOn !== s.current.endsOn)
        ? []
        : s.current.endsOn > LATEST_START
        // The next cycle would run past the last day a plan can hold.
        ? [new CycleEnded({ cycleNumber: cmd.cycleNumber }), new TrainingPlanStopped()]
        : [
            new CycleEnded({ cycleNumber: cmd.cycleNumber }),
            new CyclePlanned({
              climberId: cmd.climberId,
              cycle: generateCycle(cmd.cycleNumber + 1, s.current.endsOn, s.next),
            }),
          ],
  },
  evolve: {
    CyclePlanned: (_, e) => ({ _tag: "Active" as const, current: e.cycle, next: e.cycle.settings }),
    NextCycleAdjusted: (s, e) => (s._tag === "Active" ? { ...s, next: e.settings } : s),
    CycleRevised: (s, e) => (s._tag === "Active" ? { ...s, current: e.cycle, next: e.next } : s),
    TrainingPlanStopped: (s) =>
      s._tag === "Active" ? { _tag: "Stopped" as const, lastCycle: s.current.number } : s,
    // The CyclePlanned recorded with it replaces the current cycle.
    CycleEnded: (s) => s,
  },
}) {}
