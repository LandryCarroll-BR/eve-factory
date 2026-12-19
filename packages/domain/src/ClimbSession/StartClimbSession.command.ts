import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { PlannedWorkout } from "./PlannedWorkout.ts"

export class AlreadyStarted extends Domain.Rejection("AlreadyStarted") {}

export class ClimbSessionStarted extends Domain.Event("ClimbSessionStarted", {
  climberId: ClimberId,
  plannedWorkout: Schema.NullOr(PlannedWorkout),
}) {}

/** Start a bouldering session, optionally carrying out a planned workout. */
export class StartClimbSession extends Domain.Command(
  "StartClimbSession",
  {
    middleware: [SignedIn],
    input: {
      sessionId: ClimbSessionId,
      climberId: ClimberId,
      plannedWorkout: Schema.NullOr(PlannedWorkout),
    },
    events: [ClimbSessionStarted],
    rejects: [NotYours, AlreadyStarted],
  },
  { description: "Start a bouldering session for a climber. The caller picks a new session id." },
) {}
