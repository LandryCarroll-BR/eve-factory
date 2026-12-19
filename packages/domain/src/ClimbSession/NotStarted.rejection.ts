import * as Domain from "@alchemy.run/domain"

/** The session hasn't been started. */
export class NotStarted extends Domain.Rejection("NotStarted") {}
