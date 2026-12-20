import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "../Climber/Climber.id.ts"
import { Grade } from "../Grade.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { ChangesPastWeeks } from "./ChangesPastWeeks.rejection.ts"
import { CycleLengthOutOfRange } from "./CycleLengthOutOfRange.rejection.ts"
import { EndsInThePast } from "./EndsInThePast.rejection.ts"
import { NoActivePlan } from "./NoActivePlan.rejection.ts"
import { Cycle, CycleSettings, PhaseWeeks, SessionsPerWeek, StartDate } from "./Periodization.ts"

/** The current cycle was replanned. `next` is what the following cycle will be generated from. */
export class CycleRevised extends Domain.Event("CycleRevised", {
  climberId: ClimberId,
  cycle: Cycle,
  next: CycleSettings,
}) {}

/**
 * Edit the running cycle: its start, baseline grade, sessions per week and
 * phase lengths, all given (pass the current value to keep one). The weeks
 * from the current one on are replanned, the weeks already done keep their
 * workouts, and later cycles use the new settings.
 */
export class ReviseCurrentCycle extends Domain.Command(
  "ReviseCurrentCycle",
  {
    middleware: [SignedIn],
    input: {
      climberId: ClimberId,
      startsOn: StartDate,
      baselineGrade: Grade,
      sessionsPerWeek: SessionsPerWeek,
      weeks: PhaseWeeks,
    },
    events: [CycleRevised],
    rejects: [NotYours, NoActivePlan, CycleLengthOutOfRange, ChangesPastWeeks, EndsInThePast],
  },
  {
    description:
      "Edit the current training cycle: give its start date, baseline grade, sessions per week and weeks per phase, passing the current value for any you keep. It is replanned from this week on; weeks already done keep their phase and workouts, and later cycles use the new settings. The cycle must still total 12-17 weeks and end after today.",
  },
) {}
