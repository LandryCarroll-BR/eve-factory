import * as Number from "effect/Number"
import * as Order from "effect/Order"
import * as Schema from "effect/Schema"

/** Every V-scale boulder grade, easiest first. */
export const GRADES = [
  "VB", "V0", "V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8",
  "V9", "V10", "V11", "V12", "V13", "V14", "V15", "V16", "V17",
] as const

/** A V-scale boulder grade. */
export const Grade = Schema.Literals(GRADES)
export type Grade = typeof Grade.Type

/** A grade's position on the scale: VB is 0, V17 is 18. */
export const gradeIndex = (grade: Grade): number => GRADES.indexOf(grade)

/** Grades from easiest to hardest. */
export const GradeOrder: Order.Order<Grade> = Order.mapInput(Number.Order, gradeIndex)

/** The grade `steps` away from `grade`, held to the ends of the scale. */
export const offset = (grade: Grade, steps: number): Grade =>
  GRADES[Math.min(GRADES.length - 1, Math.max(0, gradeIndex(grade) + steps))]!

/** The harder of two grades, where `null` means none yet. */
export const hardest = (a: Grade | null, b: Grade | null): Grade | null =>
  a === null ? b : b === null ? a : Order.max(GradeOrder)(a, b)
