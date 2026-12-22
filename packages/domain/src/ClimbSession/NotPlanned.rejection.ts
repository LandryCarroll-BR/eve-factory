import * as Domain from "@alchemy.run/domain"

/** The session doesn't carry out a planned workout, so it has no circuits to add to. */
export class NotPlanned extends Domain.Rejection("NotPlanned") {}
