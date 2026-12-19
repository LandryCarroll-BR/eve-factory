import * as Schema from "effect/Schema"

/** Who climbs. Every session and plan belongs to one climber. */
export const ClimberId = Schema.String.pipe(Schema.brand("ClimberId"))
export type ClimberId = typeof ClimberId.Type
