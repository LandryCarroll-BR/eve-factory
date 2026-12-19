import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "../Climber/Climber.id.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotStarted } from "./NotStarted.rejection.ts"

export class ClimbSessionDeleted extends Domain.Event("ClimbSessionDeleted", { climberId: ClimberId }) {}

export class DeleteClimbSession extends Domain.Command(
  "DeleteClimbSession",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId },
    events: [ClimbSessionDeleted],
    rejects: [NotYours, NotStarted],
  },
  { description: "Delete an open or finished session and remove its contribution to progress." },
) {}
