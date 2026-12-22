import * as Domain from "@alchemy.run/domain"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { AlreadyFinished } from "./AlreadyFinished.rejection.ts"
import { Circuit } from "./Circuit.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotPlanned } from "./NotPlanned.rejection.ts"
import { NotStarted } from "./NotStarted.rejection.ts"

export class CircuitAdded extends Domain.Event("CircuitAdded", { circuit: Circuit }) {}

/** Add another workout to a planned session, once its planned one is done or alongside it. */
export class AddCircuit extends Domain.Command(
  "AddCircuit",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId, circuit: Circuit },
    events: [CircuitAdded],
    rejects: [NotYours, NotStarted, AlreadyFinished, NotPlanned],
  },
  {
    description:
      "Add a circuit (a workout type and its grade band) to an active session that carries out a planned workout. Circuits count up from 1; log its problems with that circuit number.",
  },
) {}
