import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "../Climber/Climber.id.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"

export class TrainingPlanStopped extends Domain.Event("TrainingPlanStopped", {}) {}

/** Stop the plan: no further cycles start. Stopping a stopped plan changes nothing. */
export class StopTrainingPlan extends Domain.Command(
  "StopTrainingPlan",
  {
    middleware: [SignedIn],
    input: { climberId: ClimberId },
    events: [TrainingPlanStopped],
    rejects: [NotYours],
  },
  { description: "Stop the climber's training plan. No further cycles start." },
) {}
