import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { CurrentActor } from "../CurrentActor.context.ts"
import { allows } from "../mayActFor.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { AddCircuit, CircuitAdded } from "./AddCircuit.command.ts"
import { AlreadyFinished } from "./AlreadyFinished.rejection.ts"
import { AttachVideo, VideoAttached } from "./AttachVideo.command.ts"
import { Circuit } from "./Circuit.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { ClimbSessionDeleted, DeleteClimbSession } from "./DeleteClimbSession.command.ts"
import { ClimbSessionFinished, FinishClimbSession } from "./FinishClimbSession.command.ts"
import { InvalidAttempts, LogProblem, ProblemLogged } from "./LogProblem.command.ts"
import { NotPlanned } from "./NotPlanned.rejection.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { PlannedWorkout } from "./PlannedWorkout.ts"
import { attemptsProblem, Problem, ProblemId, SessionSummary, summarize } from "./Problem.ts"
import { ProblemRemoved, RemoveProblem } from "./RemoveProblem.command.ts"
import { RemoveVideo, VideoRemoved } from "./RemoveVideo.command.ts"
import { AlreadyStarted, ClimbSessionStarted, StartClimbSession } from "./StartClimbSession.command.ts"
import { TooManyVideos } from "./TooManyVideos.rejection.ts"
import { UnknownCircuit } from "./UnknownCircuit.rejection.ts"
import { UnknownProblem } from "./UnknownProblem.rejection.ts"
import { MAX_VIDEOS, Video } from "./Video.ts"

const Active = Schema.TaggedStruct("Active", {
  climberId: ClimberId,
  plannedWorkout: Schema.NullOr(PlannedWorkout),
  problems: Schema.Array(Problem),
  /** Circuits added after the planned workout. State stored before circuits existed has none. */
  circuits: Schema.Array(Circuit).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Videos of the session or its problems. State stored before videos existed has none. */
  videos: Schema.Array(Video).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
})
type Active = typeof Active.Type

const Finished = Schema.TaggedStruct("Finished", {
  climberId: ClimberId,
  summary: SessionSummary,
  /** The problems it ended with, so videos can still name one. Sessions finished before videos existed have none. */
  problemIds: Schema.Array(ProblemId).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  videos: Schema.Array(Video).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
})

const Deleted = Schema.TaggedStruct("Deleted", { climberId: ClimberId })
const ClimbSessionState = Schema.Union([Schema.TaggedStruct("NotStarted", {}), Active, Finished, Deleted])
type ClimbSessionState = typeof ClimbSessionState.Type

const sessionFor = Effect.fn(function* (s: ClimbSessionState) {
  if (s._tag === "NotStarted" || s._tag === "Deleted") return yield* new NotStarted()
  if (!allows(yield* CurrentActor, s.climberId)) return yield* new NotYours()
  return s
})

const activeFor = Effect.fn(function* (s: ClimbSessionState) {
  const session = yield* sessionFor(s)
  if (session._tag === "Finished") return yield* new AlreadyFinished()
  return session
})

const withVideo = (videos: ReadonlyArray<Video>, video: Video): ReadonlyArray<Video> =>
  videos.some((v) => v.videoId === video.videoId)
    ? videos.map((v) => (v.videoId === video.videoId ? video : v))
    : [...videos, video]

const withProblem = (problems: ReadonlyArray<Problem>, problem: Problem): ReadonlyArray<Problem> =>
  problems.some((p) => p.problemId === problem.problemId)
    ? problems.map((p) => (p.problemId === problem.problemId ? problem : p))
    : [...problems, problem]

/** Whether a problem names a circuit the session has: none, or one of those added (the schema keeps it at 1 or more). */
const inCircuit = (problem: Problem, circuits: ReadonlyArray<Circuit>): boolean =>
  (problem.circuit ?? 0) <= circuits.length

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
    ProblemsBelongToACircuit: (s) => s._tag !== "Active" || s.problems.every((p) => inCircuit(p, s.circuits)),
    AtMostThirtyVideos: (s) => (s._tag !== "Active" && s._tag !== "Finished") || s.videos.length <= MAX_VIDEOS,
  },
  transitions: {
    AFinishedSessionCanOnlyBeDeleted: ({ before, after }) =>
      before._tag !== "Finished" || after._tag === "Finished" || after._tag === "Deleted",
    ADeletedSessionStaysDeleted: ({ before, after }) => before._tag !== "Deleted" || after._tag === "Deleted",
    TheClimberNeverChanges: ({ before, after }) =>
      before._tag === "NotStarted" || (after._tag !== "NotStarted" && after.climberId === before.climberId),
    CircuitsAreOnlyAdded: ({ before, after }) =>
      before._tag !== "Active" || after._tag !== "Active" || after.circuits.length >= before.circuits.length,
  },
  commands: [
    StartClimbSession,
    LogProblem,
    AddCircuit,
    RemoveProblem,
    FinishClimbSession,
    DeleteClimbSession,
    AttachVideo,
    RemoveVideo,
  ],
  keyOf: (command) => command.sessionId,
  decide: {
    StartClimbSession: Effect.fn(function* (s, cmd) {
      if (!allows(yield* CurrentActor, cmd.climberId)) return yield* new NotYours()
      if (s._tag !== "NotStarted") return yield* new AlreadyStarted()
      return [new ClimbSessionStarted({ climberId: cmd.climberId, plannedWorkout: cmd.plannedWorkout })]
    }),

    DeleteClimbSession: Effect.fn(function* (s) {
      const session = yield* sessionFor(s)
      return [new ClimbSessionDeleted({ climberId: session.climberId })]
    }),

    LogProblem: Effect.fn(function* (s, cmd) {
      const active = yield* activeFor(s)
      if (!inCircuit(cmd.problem, active.circuits)) return yield* new UnknownCircuit({ circuit: cmd.problem.circuit! })
      const reason = attemptsProblem(cmd.problem.outcome, cmd.problem.attempts)
      if (reason !== null) return yield* new InvalidAttempts({ reason })
      return [new ProblemLogged({ problem: cmd.problem })]
    }),

    AddCircuit: Effect.fn(function* (s, cmd) {
      const active = yield* activeFor(s)
      if (active.plannedWorkout === null) return yield* new NotPlanned()
      return [new CircuitAdded({ circuit: cmd.circuit })]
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

    AttachVideo: Effect.fn(function* (s, cmd) {
      const session = yield* sessionFor(s)
      const { problemId } = cmd.video
      if (problemId !== undefined) {
        const known = session._tag === "Active"
          ? session.problems.some((p) => p.problemId === problemId)
          : session.problemIds.includes(problemId)
        if (!known) return yield* new UnknownProblem({ problemId })
      }
      const replaces = session.videos.some((v) => v.videoId === cmd.video.videoId)
      if (!replaces && session.videos.length >= MAX_VIDEOS) return yield* new TooManyVideos({ max: MAX_VIDEOS })
      return [new VideoAttached({ video: cmd.video })]
    }),

    RemoveVideo: Effect.fn(function* (s, cmd) {
      const session = yield* sessionFor(s)
      return session.videos.some((v) => v.videoId === cmd.videoId) ? [new VideoRemoved({ videoId: cmd.videoId })] : []
    }),
  },
  evolve: {
    ClimbSessionStarted: (_, e) => ({
      _tag: "Active" as const,
      climberId: e.climberId,
      plannedWorkout: e.plannedWorkout,
      problems: [],
      circuits: [],
      videos: [],
    }),
    ClimbSessionDeleted: (s) =>
      s._tag === "NotStarted" ? s : { _tag: "Deleted" as const, climberId: s.climberId },
    ProblemLogged: (s, e) =>
      s._tag === "Active" ? { ...s, problems: withProblem(s.problems, e.problem) } : s,
    CircuitAdded: (s, e) => (s._tag === "Active" ? { ...s, circuits: [...s.circuits, e.circuit] } : s),
    ProblemRemoved: (s, e) =>
      s._tag === "Active"
        ? {
            ...s,
            problems: s.problems.filter((p) => p.problemId !== e.problemId),
            videos: s.videos.filter((v) => v.problemId !== e.problemId),
          }
        : s,
    ClimbSessionFinished: (s, e) =>
      s._tag === "Active"
        ? {
            _tag: "Finished" as const,
            climberId: s.climberId,
            summary: e.summary,
            problemIds: s.problems.map((p) => p.problemId),
            videos: s.videos,
          }
        : s,
    VideoAttached: (s, e) =>
      s._tag === "Active" || s._tag === "Finished" ? { ...s, videos: withVideo(s.videos, e.video) } : s,
    VideoRemoved: (s, e) =>
      s._tag === "Active" || s._tag === "Finished"
        ? { ...s, videos: s.videos.filter((v) => v.videoId !== e.videoId) }
        : s,
  },
  reply: {
    FinishClimbSession: (s) => ({ summary: s._tag === "Finished" ? s.summary : summarize([]) }),
  },
}) {}
