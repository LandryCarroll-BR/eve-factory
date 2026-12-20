import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { CyclePlanned } from "./CyclePlanned.event.ts"
import { IsoDate } from "./Periodization.ts"
import { TrainingPlanStopped } from "./StopTrainingPlan.command.ts"

export class CycleEnded extends Domain.Event("CycleEnded", { cycleNumber: Schema.Int }) {}

/**
 * The cycle's last week is over. Scheduled by `CycleRollover` for the cycle's
 * end. It reports a fact, so it never rejects: it ends the cycle and plans the
 * next one, or records nothing when that cycle is no longer current or a
 * revision has moved its end. A plan whose next cycle would run past 2099
 * stops instead. `endsOn` is left out by commands scheduled before
 * revisions existed.
 */
export class EndCycle extends Domain.Command("EndCycle", {
  input: { climberId: ClimberId, cycleNumber: Schema.Int, endsOn: Schema.optionalKey(IsoDate) },
  events: [CycleEnded, CyclePlanned, TrainingPlanStopped],
}) {}
