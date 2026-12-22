import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { AlreadyFinished } from "./AlreadyFinished.rejection.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { Problem } from "./Problem.ts"
import { UnknownCircuit } from "./UnknownCircuit.rejection.ts"

/** The attempt count doesn't fit the outcome (a flash takes exactly one attempt). */
export class InvalidAttempts extends Domain.Rejection("InvalidAttempts", { reason: Schema.String }) {}

export class ProblemLogged extends Domain.Event("ProblemLogged", { problem: Problem }) {}

/** Log a problem tried in a session. Logging a problem id again replaces that entry. */
export class LogProblem extends Domain.Command(
  "LogProblem",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId, problem: Problem },
    events: [ProblemLogged],
    rejects: [NotYours, NotStarted, AlreadyFinished, InvalidAttempts, UnknownCircuit],
  },
  {
    description:
      "Log one boulder problem in an active session: V-grade, attempts, outcome (Flash, Send or Project) and style tags. Logging the same problem id again corrects it. A problem in an added circuit names it in `circuit`.",
  },
) {}
