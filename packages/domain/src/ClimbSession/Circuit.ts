import * as Schema from "effect/Schema"
import { Grade } from "../Grade.ts"
import { WorkoutType } from "../Training/Periodization.ts"

/**
 * A workout added to a session after its planned one: another 4x4, a volume
 * circuit as a finisher, and so on. The planned workout is circuit 0 and isn't
 * stored here; added circuits count up from 1.
 */
export const Circuit = Schema.Struct({
  type: WorkoutType,
  low: Grade,
  high: Grade,
})
export type Circuit = typeof Circuit.Type
