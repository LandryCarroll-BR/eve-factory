import * as Domain from "@alchemy.run/domain"

/** The session is finished, so its log is closed. */
export class AlreadyFinished extends Domain.Rejection("AlreadyFinished") {}
