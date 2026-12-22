import * as Domain from "@alchemy.run/domain"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { mayActFor } from "../mayActFor.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { Circuit } from "./Circuit.ts"
import { ClimbSession } from "./ClimbSession.aggregate.ts"
import { PlannedWorkout } from "./PlannedWorkout.ts"
import { Problem, summarize } from "./Problem.ts"
import { Video } from "./Video.ts"

/** One session as its climber sees it: the problems logged so far, their videos, and how it ended. */
export class ClimbSessionDetail extends Domain.View(
  "ClimbSessionDetail",
  {
    version: 3,
    from: [ClimbSession],
    key: ClimbSession,
    middleware: [SignedIn],
    rejects: [NotYours],
    state: Schema.Struct({
      climberId: Schema.NullOr(ClimberId),
      status: Schema.Literals(["NotStarted", "Active", "Finished", "Deleted"]),
      plannedWorkout: Schema.NullOr(PlannedWorkout),
      /** Epoch milliseconds. */
      startedAt: Schema.NullOr(Schema.Finite),
      finishedAt: Schema.NullOr(Schema.Finite),
      problems: Schema.Array(Problem),
      /** Circuits added after the planned workout, numbered from 1 in this order. */
      circuits: Schema.Array(Circuit),
      /** Videos of the session (no `problemId`) or of one of its problems, oldest first. */
      videos: Schema.Array(Video),
      rpe: Schema.NullOr(Schema.Int),
      notes: Schema.NullOr(Schema.String),
    }),
    initial: {
      climberId: null,
      status: "NotStarted",
      plannedWorkout: null,
      startedAt: null,
      finishedAt: null,
      problems: [],
      circuits: [],
      videos: [],
      rpe: null,
      notes: null,
    },
    evolve: {
      ClimbSessionStarted: (v, e, { at }) => ({
        ...v,
        climberId: e.climberId,
        status: "Active" as const,
        plannedWorkout: e.plannedWorkout,
        startedAt: DateTime.toEpochMillis(at),
      }),
      ClimbSessionDeleted: (v) => ({
        climberId: v.climberId,
        status: "Deleted" as const,
        plannedWorkout: null,
        startedAt: null,
        finishedAt: null,
        problems: [],
        circuits: [],
        videos: [],
        rpe: null,
        notes: null,
      }),
      ProblemLogged: (v, e) => ({
        ...v,
        problems: v.problems.some((p) => p.problemId === e.problem.problemId)
          ? v.problems.map((p) => (p.problemId === e.problem.problemId ? e.problem : p))
          : [...v.problems, e.problem],
      }),
      CircuitAdded: (v, e) => ({ ...v, circuits: [...v.circuits, e.circuit] }),
      ProblemRemoved: (v, e) => ({
        ...v,
        problems: v.problems.filter((p) => p.problemId !== e.problemId),
        videos: v.videos.filter((video) => video.problemId !== e.problemId),
      }),
      VideoAttached: (v, e) => ({
        ...v,
        videos: v.videos.some((video) => video.videoId === e.video.videoId)
          ? v.videos.map((video) => (video.videoId === e.video.videoId ? e.video : video))
          : [...v.videos, e.video],
      }),
      VideoRemoved: (v, e) => ({ ...v, videos: v.videos.filter((video) => video.videoId !== e.videoId) }),
      ClimbSessionFinished: (v, e, { at }) => ({
        ...v,
        status: "Finished" as const,
        finishedAt: DateTime.toEpochMillis(at),
        rpe: e.rpe,
        notes: e.notes,
      }),
    },
    computed: { summary: (v) => summarize(v.problems) },
  },
  { description: "One bouldering session: its problems, videos, totals, RPE and notes. Watch it to follow logging live." },
) {}

/** Only the session's climber (or an agent) may read it. */
export const ClimbSessionDetailLive = ClimbSessionDetail.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, detail) {
      yield* mayActFor(detail?.climberId ?? null)
    }),
  ),
)
