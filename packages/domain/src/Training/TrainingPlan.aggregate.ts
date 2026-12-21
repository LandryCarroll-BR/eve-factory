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
  defaultsFor,
  generateCycle,
  LATEST_START,
  MAX_CYCLE_WEEKS,
  MAX_DAYS_BACK,
  MIN_CYCLE_WEEKS,
  nextSettingsAfter,
  pastBlockWeeksChanged,
  pastWeeksChanged,
  type PhaseWeeks,
  revisedWeeks,
  totalWeeks,
  weekIndexOn,
} from "./Periodization.ts"
import { PlanTypeChanged } from "./PlanTypeChanged.rejection.ts"
import { CycleRevised, ReviseCurrentCycle } from "./ReviseCurrentCycle.command.ts"
import { PlanAlreadyActive, StartTrainingPlan } from "./StartTrainingPlan.command.ts"
import { StartsTooEarly } from "./StartsTooEarly.rejection.ts"
import { StopTrainingPlan, TrainingPlanStopped } from "./StopTrainingPlan.command.ts"
import { AlreadyThatType, SwitchPlanType } from "./SwitchPlanType.command.ts"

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

/**
 * Whether the cycle lasts as long as its type allows: 3-4 months for Linear.
 * An undulating cycle's block (6-10 weeks) and deload (0-2) can only add up
 * to 6-12 weeks, so its schema already keeps it in range.
 */
const inRange = (settings: CycleSettings): boolean =>
  settings._tag === "Undulating" ||
  (totalWeeks(settings.weeks) >= MIN_CYCLE_WEEKS && totalWeeks(settings.weeks) <= MAX_CYCLE_WEEKS)

/**
 * The cycle length rejection for a linear cycle of these weeks, or `null`.
 * An undulating cycle's block and deload always add up to 6-12 weeks.
 */
const linearLengthProblem = (weeks: PhaseWeeks): CycleLengthOutOfRange | null => {
  const total = totalWeeks(weeks)
  return total < MIN_CYCLE_WEEKS || total > MAX_CYCLE_WEEKS
    ? new CycleLengthOutOfRange({ totalWeeks: total, min: MIN_CYCLE_WEEKS, max: MAX_CYCLE_WEEKS })
    : null
}

/** The cycle length rejection, or `null` when the cycle lasts as long as its type allows. */
const lengthProblem = (settings: CycleSettings): CycleLengthOutOfRange | null =>
  settings._tag === "Undulating" ? null : linearLengthProblem(settings.weeks)

/** The current cycle replanned from `startsOn`, its weeks before `done` keeping their workouts. */
const revision = (
  climberId: ClimberId,
  before: Cycle,
  startsOn: number,
  settings: CycleSettings,
  endsOn: number,
  done: number,
  next: CycleSettings,
) =>
  new CycleRevised({
    climberId,
    cycle: { number: before.number, startsOn, endsOn, settings, weeks: revisedWeeks(before, startsOn, settings, done) },
    next,
  })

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
    /** The current cycle, and the one planned next, each last as long as their type allows. */
    CycleLengthInRange: (s) => s._tag !== "Active" || (inRange(s.current.settings) && inRange(s.next)),
    /** The current cycle ends the day after its last week, so its rollover matches its weeks. */
    CycleEndsWhenItsWeeksDo: (s) =>
      s._tag !== "Active" || s.current.endsOn === cycleEnd(s.current.startsOn, s.current.settings),
  },
  transitions: {
    /** Cycle numbers never repeat or go back, even when a stopped plan starts again. */
    CyclesOnlyMoveForward: ({ before, after }) => cycleNumber(after) >= cycleNumber(before),
  },
  commands: [StartTrainingPlan, AdjustNextCycle, ReviseCurrentCycle, SwitchPlanType, StopTrainingPlan, EndCycle],
  keyOf: (command) => command.climberId,
  decide: {
    StartTrainingPlan: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      if (s._tag === "Active") return yield* new PlanAlreadyActive()
      const defaults = defaultsFor(cmd.type ?? "Linear", cmd.baselineGrade, cmd.sessionsPerWeek)
      const settings =
        defaults._tag === "Linear" && cmd.weeks !== undefined ? { ...defaults, weeks: cmd.weeks } : defaults
      const tooLong = lengthProblem(settings)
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
      const baselineGrade = cmd.baselineGrade ?? s.next.baselineGrade
      const sessionsPerWeek = cmd.sessionsPerWeek ?? s.next.sessionsPerWeek
      if (s.next._tag === "Undulating") {
        const block = cmd.block ?? { focus: s.next.focus, blockWeeks: s.next.blockWeeks, deloadWeeks: s.next.deloadWeeks }
        return [new NextCycleAdjusted({ settings: { _tag: "Undulating", baselineGrade, sessionsPerWeek, ...block } })]
      }
      const weeks = cmd.weeks ?? s.next.weeks
      const tooLong = linearLengthProblem(weeks)
      if (tooLong) return yield* tooLong
      return [new NextCycleAdjusted({ settings: { _tag: "Linear", baselineGrade, sessionsPerWeek, weeks } })]
    }),

    // One branch per type, so neither multiplies the other's paths: the Linear
    // one never reads `next`, which simply becomes the revised settings.
    ReviseCurrentCycle: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      if (s._tag !== "Active") return yield* new NoActivePlan()
      const settings = cmd.settings
      const current = s.current.settings
      if (settings._tag === "Undulating") {
        if (current._tag !== "Undulating") return yield* new PlanTypeChanged()
        const endsOn = cycleEnd(cmd.startsOn, settings)
        const today = dayAt(yield* Clock.currentTimeMillis)
        if (endsOn <= today) return yield* new EndsInThePast({ endsOn })
        const done = weekIndexOn(cmd.startsOn, today)
        const firstEditableWeek = pastBlockWeeksChanged(current, settings, done)
        if (firstEditableWeek !== null) return yield* new ChangesPastWeeks({ firstEditableWeek })
        // The next cycle keeps the focus already planned for it.
        const next: CycleSettings = s.next._tag === "Undulating" ? { ...settings, focus: s.next.focus } : settings
        return [revision(cmd.climberId, s.current, cmd.startsOn, settings, endsOn, done, next)]
      }
      if (current._tag !== "Linear") return yield* new PlanTypeChanged()
      const tooLong = linearLengthProblem(settings.weeks)
      if (tooLong) return yield* tooLong
      const endsOn = cycleEnd(cmd.startsOn, settings)
      const today = dayAt(yield* Clock.currentTimeMillis)
      if (endsOn <= today) return yield* new EndsInThePast({ endsOn })
      const done = weekIndexOn(cmd.startsOn, today)
      const firstEditableWeek = pastWeeksChanged(current.weeks, settings.weeks, done)
      if (firstEditableWeek !== null) return yield* new ChangesPastWeeks({ firstEditableWeek })
      // The new settings carry into the cycles after this one.
      return [revision(cmd.climberId, s.current, cmd.startsOn, settings, endsOn, done, settings)]
    }),

    SwitchPlanType: Effect.fn(function* (s, cmd) {
      yield* mayPlanFor(cmd.climberId)
      if (s._tag !== "Active") return yield* new NoActivePlan()
      if (s.current.settings._tag === cmd.type) return yield* new AlreadyThatType({ type: cmd.type })
      // From today, or when the current cycle was due to start if it hasn't yet.
      const startsOn = Math.max(dayAt(yield* Clock.currentTimeMillis), s.current.startsOn)
      const ended = new CycleEnded({ cycleNumber: s.current.number })
      // The new cycle would run past the last day a plan can hold.
      if (startsOn > LATEST_START) return [ended, new TrainingPlanStopped()]
      return [
        ended,
        new CyclePlanned({
          climberId: cmd.climberId,
          cycle: generateCycle(
            s.current.number + 1,
            startsOn,
            defaultsFor(cmd.type, s.current.settings.baselineGrade, s.current.settings.sessionsPerWeek),
          ),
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
    CyclePlanned: (_, e) => ({ _tag: "Active" as const, current: e.cycle, next: nextSettingsAfter(e.cycle.settings) }),
    NextCycleAdjusted: (s, e) => (s._tag === "Active" ? { ...s, next: e.settings } : s),
    CycleRevised: (s, e) => (s._tag === "Active" ? { ...s, current: e.cycle, next: e.next } : s),
    TrainingPlanStopped: (s) =>
      s._tag === "Active" ? { _tag: "Stopped" as const, lastCycle: s.current.number } : s,
    // The CyclePlanned recorded with it replaces the current cycle.
    CycleEnded: (s) => s,
  },
}) {}
