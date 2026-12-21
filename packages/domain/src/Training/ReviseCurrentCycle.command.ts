import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "../Climber/Climber.id.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { ChangesPastWeeks } from "./ChangesPastWeeks.rejection.ts"
import { CycleLengthOutOfRange } from "./CycleLengthOutOfRange.rejection.ts"
import { EndsInThePast } from "./EndsInThePast.rejection.ts"
import { NoActivePlan } from "./NoActivePlan.rejection.ts"
import { Cycle, CycleSettings, StartDate } from "./Periodization.ts"
import { PlanTypeChanged } from "./PlanTypeChanged.rejection.ts"

/** The current cycle was replanned. `next` is what the following cycle will be generated from. */
export class CycleRevised extends Domain.Event("CycleRevised", {
  climberId: ClimberId,
  cycle: Cycle,
  next: CycleSettings,
}) {}

/**
 * Edit the running cycle: its start and its settings, all given (pass the
 * current value to keep one). The weeks from the current one on are
 * replanned, the weeks already done keep their workouts, and later cycles use
 * the new settings. The type stays: `SwitchPlanType` changes it.
 */
export class ReviseCurrentCycle extends Domain.Command(
  "ReviseCurrentCycle",
  {
    middleware: [SignedIn],
    input: {
      climberId: ClimberId,
      startsOn: StartDate,
      settings: CycleSettings,
    },
    events: [CycleRevised],
    rejects: [NotYours, NoActivePlan, PlanTypeChanged, CycleLengthOutOfRange, ChangesPastWeeks, EndsInThePast],
  },
  {
    description:
      "Edit the current training cycle: give its start date and full settings of the plan's current type (Linear: baseline grade, sessions per week, weeks per phase; Undulating: baseline grade, sessions per week, focus, block weeks, deload weeks), passing the current value for any you keep. It is replanned from this week on; weeks already done keep their phase and workouts, and later cycles use the new settings (an undulating plan keeps its planned next focus). A Linear cycle totals 12-17 weeks, and an Undulating focus is fixed once its first week is done. The cycle must end after today. Use SwitchPlanType to change the type.",
  },
) {}
