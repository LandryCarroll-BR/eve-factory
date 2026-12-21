import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { Grade } from "../Grade.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { CycleLengthOutOfRange } from "./CycleLengthOutOfRange.rejection.ts"
import { CyclePlanned } from "./CyclePlanned.event.ts"
import { PhaseWeeks, PlanType, SessionsPerWeek, StartDate } from "./Periodization.ts"
import { StartsTooEarly } from "./StartsTooEarly.rejection.ts"

export class PlanAlreadyActive extends Domain.Rejection("PlanAlreadyActive") {}

/**
 * Start periodized training: the first cycle is generated from the settings,
 * and each cycle starts the next when it ends.
 */
export class StartTrainingPlan extends Domain.Command(
  "StartTrainingPlan",
  {
    middleware: [SignedIn],
    input: {
      climberId: ClimberId,
      startsOn: StartDate,
      baselineGrade: Grade,
      sessionsPerWeek: SessionsPerWeek,
      /** Leave out for Linear. */
      type: Schema.optionalKey(PlanType),
      /** A Linear plan's phase lengths; leave out for the default 5 / 4 / 4 / 1 weeks. */
      weeks: Schema.optionalKey(PhaseWeeks),
    },
    events: [CyclePlanned],
    rejects: [NotYours, PlanAlreadyActive, CycleLengthOutOfRange, StartsTooEarly],
  },
  {
    description:
      "Start a repeating training plan. Linear (the default): capacity, strength, power, then deload, about 3-4 months per cycle. Undulating: an 8-week block that trains every quality each week with most sessions on one focus (strength first, then power, then capacity in later cycles), then a deload week. The baseline grade is the hardest V-grade the climber sends reliably today. The start may be at most a week ago.",
  },
) {}
