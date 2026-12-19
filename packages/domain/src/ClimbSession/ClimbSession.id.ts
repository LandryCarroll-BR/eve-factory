import * as Schema from "effect/Schema"

/** One visit to the gym. The client makes the id (a UUID) when the session starts. */
export const ClimbSessionId = Schema.String.pipe(Schema.brand("ClimbSessionId"))
export type ClimbSessionId = typeof ClimbSessionId.Type
