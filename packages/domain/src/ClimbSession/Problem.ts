import * as Schema from "effect/Schema"
import { type Grade, Grade as GradeSchema, hardest } from "../Grade.ts"

/** How a problem went: sent first try, sent after falls, or not sent yet. */
export const Outcome = Schema.Literals(["Flash", "Send", "Project"])
export type Outcome = typeof Outcome.Type

/** What a problem asks of the climber: holds, angle and movement. */
export const Style = Schema.Literals([
  "Crimp", "Sloper", "Pinch", "Pocket",
  "Slab", "Vertical", "Overhang", "Roof",
  "Dyno", "Compression", "Coordination", "Mantle",
])
export type Style = typeof Style.Type

/** Names a problem within a session. The client makes it, so logging again updates that entry. */
export const ProblemId = Schema.String.pipe(Schema.brand("ProblemId"))
export type ProblemId = typeof ProblemId.Type

/** One problem tried in a session. */
export const Problem = Schema.Struct({
  problemId: ProblemId,
  grade: GradeSchema,
  attempts: Schema.Int,
  outcome: Outcome,
  styles: Schema.Array(Style),
  /** The added circuit this problem belongs to (1 and up). Absent for the planned workout, or an unplanned session. */
  circuit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
})
export type Problem = typeof Problem.Type

/** A session's totals. Sends include flashes. */
export const SessionSummary = Schema.Struct({
  problems: Schema.Int,
  attempts: Schema.Int,
  sends: Schema.Int,
  flashes: Schema.Int,
  hardestSend: Schema.NullOr(GradeSchema),
})
export type SessionSummary = typeof SessionSummary.Type

/** The totals of a list of problems. */
export const summarize = (problems: ReadonlyArray<Problem>): SessionSummary => {
  let attempts = 0
  let sends = 0
  let flashes = 0
  let hardestSend: Grade | null = null
  for (const problem of problems) {
    attempts += problem.attempts
    if (problem.outcome === "Project") continue
    sends += 1
    if (problem.outcome === "Flash") flashes += 1
    hardestSend = hardest(hardestSend, problem.grade)
  }
  return { problems: problems.length, attempts, sends, flashes, hardestSend }
}

/** Why an attempt count is impossible for an outcome, or `null` when it is fine. */
export const attemptsProblem = (outcome: Outcome, attempts: number): string | null =>
  attempts < 1
    ? "attempts must be at least 1"
    : outcome === "Flash" && attempts !== 1
      ? "a flash is sent on the first attempt"
      : outcome === "Send" && attempts < 2
        ? "a send on the first attempt is a flash"
        : null
