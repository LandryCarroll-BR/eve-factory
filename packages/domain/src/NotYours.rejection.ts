import * as Domain from "@alchemy.run/domain"

/** The caller may not read or change another climber's data. */
export class NotYours extends Domain.Rejection("NotYours") {}
