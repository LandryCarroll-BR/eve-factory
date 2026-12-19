import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ClimberId } from "../Climber/Climber.id.ts"
import { Grade } from "../Grade.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { CycleLengthOutOfRange } from "./CycleLengthOutOfRange.rejection.ts"
import { NoActivePlan } from "./NoActivePlan.rejection.ts"
import { CycleSettings, PhaseWeeks, SessionsPerWeek } from "./Periodization.ts"

/** The settings the next cycle will be generated from. */
export class NextCycleAdjusted extends Domain.Event("NextCycleAdjusted", { settings: CycleSettings }) {}

/** Change what the next cycle is generated from, such as a new baseline grade. */
export class AdjustNextCycle extends Domain.Command(
  "AdjustNextCycle",
  {
    middleware: [SignedIn],
    input: {
      climberId: ClimberId,
      baselineGrade: Schema.optionalKey(Grade),
      sessionsPerWeek: Schema.optionalKey(SessionsPerWeek),
      weeks: Schema.optionalKey(PhaseWeeks),
    },
    events: [NextCycleAdjusted],
    rejects: [NotYours, NoActivePlan, CycleLengthOutOfRange],
  },
  { description: "Change the settings the next training cycle is generated from. The current cycle is unchanged." },
) {}
