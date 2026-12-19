import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { CurrentActor } from "../CurrentActor.context.ts"
import { allows } from "../mayActFor.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { AlreadyFinished } from "./AlreadyFinished.rejection.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { ClimbSessionFinished, FinishClimbSession } from "./FinishClimbSession.command.ts"
import { InvalidAttempts, LogProblem, ProblemLogged } from "./LogProblem.command.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { PlannedWorkout } from "./PlannedWorkout.ts"
import { attemptsProblem, Problem, SessionSummary, summarize } from "./Problem.ts"
import { ProblemRemoved, RemoveProblem } from "./RemoveProblem.command.ts"
import { AlreadyStarted, ClimbSessionStarted, StartClimbSession } from "./StartClimbSession.command.ts"

const Active = Schema.TaggedStruct("Active", {
  climberId: ClimberId,
  plannedWorkout: Schema.NullOr(PlannedWorkout),
  problems: Schema.Array(Problem),
})
type Active = typeof Active.Type

const Finished = Schema.TaggedStruct("Finished", {
  climberId: ClimberId,
  summary: SessionSummary,
})

const ClimbSessionState = Schema.Union([Schema.TaggedStruct("NotStarted", {}), Active, Finished])
type ClimbSessionState = typeof ClimbSessionState.Type

/** The active session, if the current actor may change it; otherwise the rejection. */
const activeFor = Effect.fn(function* (s: ClimbSessionState) {
  if (s._tag === "NotStarted") return yield* new NotStarted()
  if (!allows(yield* CurrentActor, s.climberId)) return yield* new NotYours()
  if (s._tag === "Finished") return yield* new AlreadyFinished()
  return s
})

const withProblem = (problems: ReadonlyArray<Problem>, problem: Problem): ReadonlyArray<Problem> =>
  problems.some((p) => p.problemId === problem.problemId)
    ? problems.map((p) => (p.problemId === problem.problemId ? problem : p))
    : [...problems, problem]

/**
 * One bouldering session: started, problems logged as they are tried, then
 * finished with an RPE. Only its climber (or an agent) may change it.
 */
export class ClimbSession extends Domain.Aggregate("ClimbSession", {
  id: ClimbSessionId,
  state: ClimbSessionState,
  initial: { _tag: "NotStarted" },
  invariants: {
    AttemptsFitOutcomes: (s) =>
      s._tag !== "Active" || s.problems.every((p) => attemptsProblem(p.outcome, p.attempts) === null),
  },
  transitions: {
    AFinishedSessionStaysFinished: ({ before, after }) => before._tag !== "Finished" || after._tag === "Finished",
    TheClimberNeverChanges: ({ before, after }) =>
      before._tag === "NotStarted" || (after._tag !== "NotStarted" && after.climberId === before.climberId),
  },
  commands: [StartClimbSession, LogProblem, RemoveProblem, FinishClimbSession],
  keyOf: (command) => command.sessionId,
  decide: {
    StartClimbSession: Effect.fn(function* (s, cmd) {
      if (!allows(yield* CurrentActor, cmd.climberId)) return yield* new NotYours()
      if (s._tag !== "NotStarted") return yield* new AlreadyStarted()
      return [new ClimbSessionStarted({ climberId: cmd.climberId, plannedWorkout: cmd.plannedWorkout })]
    }),

    LogProblem: Effect.fn(function* (s, cmd) {
      yield* activeFor(s)
      const reason = attemptsProblem(cmd.problem.outcome, cmd.problem.attempts)
      if (reason !== null) return yield* new InvalidAttempts({ reason })
      return [new ProblemLogged({ problem: cmd.problem })]
    }),

    RemoveProblem: Effect.fn(function* (s, cmd) {
      const active = yield* activeFor(s)
      return active.problems.some((p) => p.problemId === cmd.problemId)
        ? [new ProblemRemoved({ problemId: cmd.problemId })]
        : []
    }),

    FinishClimbSession: Effect.fn(function* (s, cmd) {
      const active = yield* activeFor(s)
      return [
        new ClimbSessionFinished({
          climberId: active.climberId,
          plannedWorkout: active.plannedWorkout,
          rpe: cmd.rpe,
          notes: cmd.notes,
          summary: summarize(active.problems),
        }),
      ]
    }),
  },
  evolve: {
    ClimbSessionStarted: (_, e) => ({
      _tag: "Active" as const,
      climberId: e.climberId,
      plannedWorkout: e.plannedWorkout,
      problems: [],
    }),
    ProblemLogged: (s, e) =>
      s._tag === "Active" ? { ...s, problems: withProblem(s.problems, e.problem) } : s,
    ProblemRemoved: (s, e) =>
      s._tag === "Active"
        ? { ...s, problems: s.problems.filter((p) => p.problemId !== e.problemId) }
        : s,
    ClimbSessionFinished: (s, e) =>
      s._tag === "Active" ? { _tag: "Finished" as const, climberId: s.climberId, summary: e.summary } : s,
  },
  reply: {
    FinishClimbSession: (s) => ({ summary: s._tag === "Finished" ? s.summary : summarize([]) }),
  },
}) {}
