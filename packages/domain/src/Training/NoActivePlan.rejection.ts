import * as Domain from "@alchemy.run/domain"

/** The climber has no training plan running. */
export class NoActivePlan extends Domain.Rejection("NoActivePlan") {}
