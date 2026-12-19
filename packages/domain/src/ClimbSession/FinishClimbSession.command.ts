import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { AlreadyFinished } from "./AlreadyFinished.rejection.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { PlannedWorkout } from "./PlannedWorkout.ts"
import { SessionSummary } from "./Problem.ts"

/** Rate of perceived exertion for the whole session, 1 (easy) to 10 (maximal). */
export const Rpe = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))

export class ClimbSessionFinished extends Domain.Event("ClimbSessionFinished", {
  climberId: ClimberId,
  plannedWorkout: Schema.NullOr(PlannedWorkout),
  rpe: Rpe,
  notes: Schema.NullOr(Schema.String),
  summary: SessionSummary,
}) {}

/** Finish a session with how hard it felt. The session's totals are recorded with it. */
export class FinishClimbSession extends Domain.Command(
  "FinishClimbSession",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId, rpe: Rpe, notes: Schema.NullOr(Schema.String) },
    events: [ClimbSessionFinished],
    rejects: [NotYours, NotStarted, AlreadyFinished],
    reply: { summary: SessionSummary },
  },
  { description: "Finish an active session with its RPE (1-10) and optional notes. Replies with the session's totals." },
) {}
