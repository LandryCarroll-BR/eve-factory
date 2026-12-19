import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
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

/** A calendar date, `YYYY-MM-DD`. */
export const IsoDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))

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

const addWeeks = (isoDate: string, weeks: number): string =>
  DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(`${isoDate}T00:00:00Z`), { weeks }))

/** Generate cycle `number`, starting on `startsOn`, from its settings. */
export const generateCycle = (number: number, startsOn: string, settings: CycleSettings): Cycle => {
  const phases = phasesOf(settings.weeks)
  return {
    number,
    startsOn,
    endsOn: addWeeks(startsOn, phases.length),
    settings,
    weeks: phases.map((phase, i) => ({
      week: i + 1,
      phase,
      startsOn: addWeeks(startsOn, i),
      workouts: workoutsFor(phase, settings.baselineGrade, settings.sessionsPerWeek),
    })),
  }
}

/** The week of `cycle` that `isoDate` falls in, if any. */
export const weekOn = (cycle: Cycle, isoDate: string): Week | undefined =>
  isoDate < cycle.startsOn || isoDate >= cycle.endsOn
    ? undefined
    : cycle.weeks.findLast((week) => week.startsOn <= isoDate)
