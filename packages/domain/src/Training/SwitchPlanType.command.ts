import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "../Climber/Climber.id.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { CyclePlanned } from "./CyclePlanned.event.ts"
import { CycleEnded } from "./EndCycle.command.ts"
import { NoActivePlan } from "./NoActivePlan.rejection.ts"
import { PlanType } from "./Periodization.ts"
import { TrainingPlanStopped } from "./StopTrainingPlan.command.ts"

/** The plan is already of the type asked for. */
export class AlreadyThatType extends Domain.Rejection("AlreadyThatType", { type: PlanType }) {}

/**
 * Change the plan's type: the running cycle ends today, and the next cycle,
 * of the new type with its default lengths, starts today (or on the current
 * cycle's start, if that is still ahead). The baseline grade
 * and sessions per week carry over, and logged sessions stay.
 */
export class SwitchPlanType extends Domain.Command(
  "SwitchPlanType",
  {
    middleware: [SignedIn],
    input: { climberId: ClimberId, type: PlanType },
    events: [CycleEnded, CyclePlanned, TrainingPlanStopped],
    rejects: [NotYours, NoActivePlan, AlreadyThatType],
  },
  {
    description:
      "Switch the training plan between Linear (capacity, then strength, then power, then deload; 12-17 weeks) and Undulating (one block training every quality each week with most sessions on one focus, then a deload; 6-12 weeks; the focus rotates each cycle). It ends the current cycle today and starts a new cycle of that type today (or on the current cycle's start date if it has not started yet), keeping the baseline grade and sessions per week.",
  },
) {}

