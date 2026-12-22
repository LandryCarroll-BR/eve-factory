import type { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { type Problem, ProblemId } from "@climb/domain/ClimbSession/Problem"
import { GRADES, type Grade, gradeIndex } from "@climb/domain/Grade"
import type { WorkoutType } from "@climb/domain/Training/Periodization"

/**
 * How the Log screen guides a planned workout. Three shapes cover the six
 * workout types:
 *
 * - `Rounds` (4x4s): pick the problems once, then lap them round by round.
 * - `Attempts` (limit, projecting, power): work one problem attempt by
 *   attempt, resting after each.
 * - `Count` (volume circuit, easy volume): log problems toward a target.
 *
 * A session guides its planned workout as circuit 0, then each circuit added
 * to it (stored on the session) in turn. Each guided problem has a
 * deterministic id within its circuit, and logging it again (another lap,
 * another attempt) updates that entry. Progress is read back from the
 * session's problems, so a reload picks up where it left off.
 */
export type Guide =
  | { readonly shape: "Rounds"; readonly problems: number; readonly rounds: number; readonly rest: number; readonly cue: string }
  | {
      readonly shape: "Attempts"
      readonly rest: number
      readonly cue: string
      /** A cue shown once this many attempts have been logged. */
      readonly late?: { readonly after: number; readonly cue: string }
    }
  | { readonly shape: "Count"; readonly target: number; readonly cue: string }

/** Each workout type's guide. Rests are in seconds. */
export const GUIDES: Record<WorkoutType, Guide> = {
  FourByFours: {
    shape: "Rounds",
    problems: 4,
    rounds: 4,
    rest: 210,
    cue: "Climb all four back to back, no rest between problems. Rest when the round is done.",
  },
  LimitBouldering: {
    shape: "Attempts",
    rest: 240,
    cue: "Full rest between attempts. Move on after a send, or when attempts stop getting better.",
    late: { after: 20, cue: "That's a solid limit session. Finish while your attempts are still good." },
  },
  Projecting: {
    shape: "Attempts",
    rest: 180,
    cue: "One or two problems. Work the sections, then try to link them.",
  },
  PowerBouldering: {
    shape: "Attempts",
    rest: 180,
    cue: "Every attempt at full intensity. Rest until you feel fresh again.",
    late: { after: 15, cue: "Stop as soon as moves slow down. Power doesn't come from tired attempts." },
  },
  VolumeCircuit: {
    shape: "Count",
    target: 15,
    cue: "Keep moving: short rests, clean and quiet feet.",
  },
  EasyVolume: {
    shape: "Count",
    target: 10,
    cue: "Easy and relaxed. Leave the gym feeling fresh.",
  },
}

/** The grades from `low` to `high`, both included. */
export const bandGrades = (low: Grade, high: Grade): ReadonlyArray<Grade> =>
  GRADES.slice(Math.min(gradeIndex(low), gradeIndex(high)), Math.max(gradeIndex(low), gradeIndex(high)) + 1)

/** `count` grades spread evenly across the band, easiest first. */
export const spread = (low: Grade, high: Grade, count: number): ReadonlyArray<Grade> => {
  const band = bandGrades(low, high)
  return Array.from({ length: count }, (_, i) =>
    band[count === 1 ? 0 : Math.round((i * (band.length - 1)) / (count - 1))]!)
}

/**
 * The id prefix of a circuit's guided problems. Circuit 0, the planned
 * workout, keeps the prefix it had before circuits existed.
 */
const prefix = (sessionId: ClimbSessionId, circuit: number) =>
  circuit === 0 ? `${sessionId}:g:` : `${sessionId}:c${circuit}:g:`

/** The id of a circuit's `index`th guided problem (0-based). */
export const guidedId = (sessionId: ClimbSessionId, circuit: number, index: number): ProblemId =>
  ProblemId.make(`${prefix(sessionId, circuit)}${index}`)

const indexIn = (sessionId: ClimbSessionId, circuit: number, problem: Problem): number | null => {
  const start = prefix(sessionId, circuit)
  if ((problem.circuit ?? 0) !== circuit || !problem.problemId.startsWith(start)) return null
  const index = Number(problem.problemId.slice(start.length))
  return Number.isInteger(index) ? index : null
}

/** A circuit's guided problems, by index. Problems logged with the generic form, or in other circuits, are left out. */
export const guidedProblems = (
  sessionId: ClimbSessionId,
  circuit: number,
  problems: ReadonlyArray<Problem>,
): ReadonlyArray<Problem> =>
  problems
    .flatMap((p) => {
      const index = indexIn(sessionId, circuit, p)
      return index === null ? [] : [{ p, index }]
    })
    .toSorted((a, b) => a.index - b.index)
    .map(({ p }) => p)

/** The index the circuit's next new guided problem takes. */
export const nextIndex = (sessionId: ClimbSessionId, circuit: number, problems: ReadonlyArray<Problem>): number =>
  Math.max(-1, ...problems.map((p) => indexIn(sessionId, circuit, p) ?? -1)) + 1

/**
 * One more go on a problem: a lap of a 4x4 or one attempt. Its attempts add
 * up. Once sent it stays sent (a flash only if sent on the very first go), and
 * until then it is a project. A problem in an added circuit names it.
 */
export const lap = (
  previous: Problem | undefined,
  problemId: ProblemId,
  grade: Grade,
  sent: boolean,
  circuit = 0,
): Problem => {
  const attempts = (previous?.attempts ?? 0) + 1
  const sentEver = sent || (previous !== undefined && previous.outcome !== "Project")
  return {
    problemId,
    grade: previous?.grade ?? grade,
    attempts,
    outcome: sentEver ? (attempts === 1 ? "Flash" : "Send") : "Project",
    styles: previous?.styles ?? [],
    ...(circuit === 0 ? {} : { circuit }),
  }
}

/** Where a 4x4 stands: rounds finished, and which problem is up next (`null` once every round is done). */
export const roundsProgress = (
  guide: { readonly problems: number; readonly rounds: number },
  sessionId: ClimbSessionId,
  circuit: number,
  problems: ReadonlyArray<Problem>,
): { readonly done: number; readonly next: number | null; readonly laps: ReadonlyArray<number> } => {
  const byId = new Map(guidedProblems(sessionId, circuit, problems).map((p) => [p.problemId, p]))
  const laps = Array.from({ length: guide.problems }, (_, i) => byId.get(guidedId(sessionId, circuit, i))?.attempts ?? 0)
  const done = Math.min(guide.rounds, ...laps)
  const next = done >= guide.rounds ? null : laps.findIndex((n) => n === done)
  return { done, next, laps }
}

/** `210` as `3:30`. */
export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
