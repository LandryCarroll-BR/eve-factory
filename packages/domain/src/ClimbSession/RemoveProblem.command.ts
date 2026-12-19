import * as Domain from "@alchemy.run/domain"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { AlreadyFinished } from "./AlreadyFinished.rejection.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { ProblemId } from "./Problem.ts"

export class ProblemRemoved extends Domain.Event("ProblemRemoved", { problemId: ProblemId }) {}

/** Remove a problem logged by mistake. Removing one that isn't there changes nothing. */
export class RemoveProblem extends Domain.Command(
  "RemoveProblem",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId, problemId: ProblemId },
    events: [ProblemRemoved],
    rejects: [NotYours, NotStarted, AlreadyFinished],
  },
  { description: "Remove a problem logged by mistake from an active session." },
) {}
