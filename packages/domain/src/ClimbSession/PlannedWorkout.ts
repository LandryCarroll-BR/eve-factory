import * as Schema from "effect/Schema"

/** Which planned workout a session carries out: a slot in a week of a training cycle. */
export const PlannedWorkout = Schema.Struct({
  cycle: Schema.Int,
  week: Schema.Int,
  slot: Schema.Int,
})
export type PlannedWorkout = typeof PlannedWorkout.Type
