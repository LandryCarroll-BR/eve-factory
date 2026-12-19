import * as Domain from "@alchemy.run/domain"
import * as Layer from "effect/Layer"
import { ClimberDashboard, ClimberDashboardLive } from "./Climber/ClimberDashboard.view.ts"
import { ClimbSession } from "./ClimbSession/ClimbSession.aggregate.ts"
import { ClimbSessionDetail, ClimbSessionDetailLive } from "./ClimbSession/ClimbSessionDetail.view.ts"
import { CycleRollover, CycleRolloverLive } from "./Training/CycleRollover.policy.ts"
import { TrainingPlan } from "./Training/TrainingPlan.aggregate.ts"

/** Indoor bouldering: sessions logged problem by problem, and periodized training plans. */
export class Climbing extends Domain.Model("Climbing", {
  aggregates: [ClimbSession, TrainingPlan],
  views: [ClimbSessionDetail, ClimberDashboard],
  policies: [CycleRollover],
  sometimes: {
    /** The app can be used: a climber can send a problem in a finished session. */
    ASessionEndsWithASend: (climbing) =>
      climbing.ClimbSession.some(
        (session) => session.state._tag === "Finished" && session.state.summary.sends > 0,
      ),
  },
}) {}

/** Who may read each key: the `validate` of every guarded view. */
export const ClimbingReads = Layer.mergeAll(ClimbSessionDetailLive, ClimberDashboardLive)

/** Every policy implementation, and who may read each key. */
export const ClimbingHandlers = Layer.mergeAll(ClimbingReads, CycleRolloverLive)
