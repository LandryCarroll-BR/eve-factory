import * as Domain from "@alchemy.run/domain"

/** A revision can't change the plan's type: switching type ends the cycle, through `SwitchPlanType`. */
export class PlanTypeChanged extends Domain.Rejection("PlanTypeChanged") {}
