import * as Domain from "@alchemy.run/domain"
import { Climbing } from "./Climbing.model.ts"

/**
 * What the climber's app (and, later, a coaching agent) reaches. Each entry
 * authorizes itself, through its `decide` or `validate`.
 */
export class ClimberApi extends Domain.Api(
  "ClimberApi",
  {
    model: Climbing,
    commands: [
      "StartClimbSession",
      "LogProblem",
      "AddCircuit",
      "RemoveProblem",
      "FinishClimbSession",
      "DeleteClimbSession",
      "AttachVideo",
      "RemoveVideo",
      "StartTrainingPlan",
      "AdjustNextCycle",
      "ReviseCurrentCycle",
      "SwitchPlanType",
      "StopTrainingPlan",
    ],
    views: ["ClimberDashboard", "ClimbSessionDetail"],
  },
  { description: "Log indoor bouldering sessions and follow a periodized training plan." },
) {}
