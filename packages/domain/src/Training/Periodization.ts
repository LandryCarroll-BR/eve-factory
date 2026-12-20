import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import { type Grade, Grade as GradeSchema, offset } from "../Grade.ts"

/**
 * A training cycle runs capacity, then strength, then power, then a deload,
 * and then the next cycle starts. This file is the rule-based template: pure
 * functions from a cycle's settings to its weeks and workouts.
 */

/** The four blocks of a cycle, in order. */
export const PHASES = ["Capacity", "Strength", "Power", "Deload"] as const
export const Phase = Schema.Literals(PHASES)
export type Phase = typeof Phase.Type

/** How many weeks each phase lasts. */
export const PhaseWeeks = Schema.Struct({
  capacity: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  strength: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  power: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  deload: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
})
export type PhaseWeeks = typeof PhaseWeeks.Type

/** 5 + 4 + 4 + 1 = 14 weeks, a little over three months. */
export const DEFAULT_WEEKS: PhaseWeeks = { capacity: 5, strength: 4, power: 4, deload: 1 }

/** A cycle lasts about 3 to 4 months. */
export const MIN_CYCLE_WEEKS = 12
export const MAX_CYCLE_WEEKS = 17

export const totalWeeks = (weeks: PhaseWeeks): number =>
  weeks.capacity + weeks.strength + weeks.power + weeks.deload

/** Planned gym sessions per week. */
export const SessionsPerWeek = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))

const DAY_MS = 86_400_000

/** A calendar day, counted from 1970-01-01. */
export type Day = number

/** The day `YYYY-MM-DD` names. */
export const dayOf = (isoDate: string): Day => Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS)

/** The `YYYY-MM-DD` of a day. */
export const isoOf = (day: Day): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

/** The start of a day, in epoch milliseconds. */
export const dayStartMillis = (day: Day): number => day * DAY_MS

/** The day an instant falls on, in UTC. */
export const dayAt = (epochMillis: number): Day => Math.floor(epochMillis / DAY_MS)

/** How many days before the day it is set up a plan may start: last week's Monday still works. */
export const MAX_DAYS_BACK = 7

/**
 * A calendar day in this century. It is stored and sent as `YYYY-MM-DD`, and
 * decodes to a whole day number, so plans can add weeks with plain arithmetic
 * (and the prover can generate any day).
 */
export const IsoDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)).pipe(
  Schema.decodeTo(
    Schema.Int.check(Schema.isBetween({ minimum: dayOf("2000-01-01"), maximum: dayOf("2099-12-31") })),
    SchemaTransformation.transform({ decode: dayOf, encode: isoOf }),
  ),
)

/** The last day a plan may run to: the end of `IsoDate`'s range. */
export const LAST_DAY: Day = dayOf("2099-12-31")

/** The latest day a cycle may start, so the longest cycle still ends by {@link LAST_DAY}. */
export const LATEST_START: Day = LAST_DAY - 7 * MAX_CYCLE_WEEKS

/** A day a plan's cycle may start on: early enough that it ends within `IsoDate`'s range. */
export const StartDate = IsoDate.check(Schema.isLessThanOrEqualTo(LATEST_START))

/** What a cycle is generated from. The baseline is the hardest grade the climber sends reliably now. */
export const CycleSettings = Schema.Struct({
  baselineGrade: GradeSchema,
  sessionsPerWeek: SessionsPerWeek,
  weeks: PhaseWeeks,
})
export type CycleSettings = typeof CycleSettings.Type

/** The kinds of workout the template plans. */
export const WorkoutType = Schema.Literals([
  "FourByFours",
  "VolumeCircuit",
  "LimitBouldering",
  "Projecting",
  "PowerBouldering",
  "EasyVolume",
])
export type WorkoutType = typeof WorkoutType.Type

/** One planned gym session: what to do, and the grades to do it on. */
export const Workout = Schema.Struct({
  slot: Schema.Int,
  type: WorkoutType,
  low: GradeSchema,
  high: GradeSchema,
})
export type Workout = typeof Workout.Type

export const Week = Schema.Struct({
  /** 1-based, within the cycle. */
  week: Schema.Int,
  phase: Phase,
  startsOn: IsoDate,
  workouts: Schema.Array(Workout),
})
export type Week = typeof Week.Type

export const Cycle = Schema.Struct({
  /** 1 for a plan's first cycle, then counting up. */
  number: Schema.Int,
  startsOn: IsoDate,
  /** The day after the last week: the next cycle's start. */
  endsOn: IsoDate,
  settings: CycleSettings,
  weeks: Schema.Array(Week),
})
export type Cycle = typeof Cycle.Type

/** What each workout is for, for people (and agents) reading the plan. */
export const WORKOUTS: Record<WorkoutType, { readonly title: string; readonly description: string }> = {
  FourByFours: {
    title: "4x4s",
    description: "Four problems back to back, four rounds, 3-4 minutes rest between rounds. Builds capacity to keep pulling when pumped.",
  },
  VolumeCircuit: {
    title: "Volume circuit",
    description: "Lots of moderate problems with short rests. Focus on clean, quiet movement.",
  },
  LimitBouldering: {
    title: "Limit bouldering",
    description: "Short, hard problems near your max. Full rest (3-5 minutes) between attempts. Quality over quantity.",
  },
  Projecting: {
    title: "Projecting",
    description: "Work one or two problems at or above your max. Break them into sections and link them up.",
  },
  PowerBouldering: {
    title: "Power bouldering",
    description: "Dynamic, explosive moves and short maximal efforts. Stop as soon as moves slow down.",
  },
  EasyVolume: {
    title: "Easy volume",
    description: "Deload: easy problems well below your max. Leave the gym feeling fresh.",
  },
}

/** The workouts a phase rotates through, as grade bands relative to the baseline. */
const ROTATION: Record<Phase, ReadonlyArray<{ type: WorkoutType; low: number; high: number }>> = {
  Capacity: [
    { type: "FourByFours", low: -3, high: -2 },
    { type: "VolumeCircuit", low: -4, high: -2 },
  ],
  Strength: [
    { type: "LimitBouldering", low: -1, high: 0 },
    { type: "Projecting", low: 0, high: 1 },
    { type: "VolumeCircuit", low: -3, high: -2 },
  ],
  Power: [
    { type: "PowerBouldering", low: -1, high: 1 },
    { type: "LimitBouldering", low: -1, high: 0 },
  ],
  Deload: [{ type: "EasyVolume", low: -6, high: -4 }],
}

const workoutsFor = (phase: Phase, baseline: Grade, sessionsPerWeek: number): ReadonlyArray<Workout> => {
  const rotation = ROTATION[phase]
  return Array.from({ length: sessionsPerWeek }, (_, slot) => {
    const template = rotation[slot % rotation.length]!
    return {
      slot,
      type: template.type,
      low: offset(baseline, template.low),
      high: offset(baseline, template.high),
    }
  })
}

/** The phase of each week, in order. */
export const phasesOf = (weeks: PhaseWeeks): ReadonlyArray<Phase> => [
  ...Array.from({ length: weeks.capacity }, () => "Capacity" as const),
  ...Array.from({ length: weeks.strength }, () => "Strength" as const),
  ...Array.from({ length: weeks.power }, () => "Power" as const),
  ...Array.from({ length: weeks.deload }, () => "Deload" as const),
]

/** The day after the last week of a cycle that starts on `startsOn`: the next cycle's start. */
export const cycleEnd = (startsOn: Day, weeks: PhaseWeeks): Day => startsOn + 7 * totalWeeks(weeks)

/** The weeks of a cycle that starts on `startsOn`, each with its phase and workouts. */
export const cycleWeeks = (startsOn: Day, settings: CycleSettings): ReadonlyArray<Week> =>
  phasesOf(settings.weeks).map((phase, i) => ({
    week: i + 1,
    phase,
    startsOn: startsOn + 7 * i,
    workouts: workoutsFor(phase, settings.baselineGrade, settings.sessionsPerWeek),
  }))

/**
 * Generate cycle `number`, starting on `startsOn`, from its settings.
 * `cycleWeeks` builds lists whose length the prover cannot read; what is left
 * shows it that the settings pass through unchanged.
 */
export const generateCycle = (number: number, startsOn: Day, settings: CycleSettings): Cycle => ({
  number,
  startsOn,
  endsOn: cycleEnd(startsOn, settings.weeks),
  settings,
  weeks: cycleWeeks(startsOn, settings),
})

/**
 * The index (0-based) of the week holding `day` in a cycle starting on
 * `startsOn`: negative before the cycle starts. The weeks before it are done.
 */
export const weekIndexOn = (startsOn: Day, day: Day): number => Math.floor((day - startsOn) / 7)

/**
 * The first week (1-based) whose phase a revision may change, when the phases
 * of the weeks before `done` (the current week's index) must stay as they were;
 * or `null` when the new lengths keep them. Week `i`'s phase is how many phase
 * boundaries lie at or before it, so the done weeks keep their phases exactly
 * when every boundary, capped at `done`, is unchanged.
 */
export const pastWeeksChanged = (before: PhaseWeeks, after: PhaseWeeks, done: number): number | null => {
  const cap = (n: number) => Math.min(n, done)
  const keeps =
    cap(before.capacity) === cap(after.capacity) &&
    cap(before.capacity + before.strength) === cap(after.capacity + after.strength) &&
    cap(before.capacity + before.strength + before.power) === cap(after.capacity + after.strength + after.power)
  return keeps ? null : Math.max(done, 0) + 1
}

/**
 * The weeks of a revised cycle: the new layout from `startsOn`, except that
 * each week before `done` keeps the workouts it was planned with, so sessions
 * logged against them still name what was planned.
 */
export const revisedWeeks = (
  before: Cycle,
  startsOn: Day,
  settings: CycleSettings,
  done: number,
): ReadonlyArray<Week> =>
  cycleWeeks(startsOn, settings).map((week, i) => {
    const kept = i < done ? before.weeks[i] : undefined
    return kept === undefined ? week : { ...week, workouts: kept.workouts }
  })

/** The week of `cycle` that `day` falls in, if any. */
export const weekOn = (cycle: Cycle, day: Day): Week | undefined =>
  day < cycle.startsOn || day >= cycle.endsOn ? undefined : cycle.weeks.findLast((week) => week.startsOn <= day)
