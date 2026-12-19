import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"

/** A cycle must last about 3 to 4 months: between the minimum and maximum weeks. */
export class CycleLengthOutOfRange extends Domain.Rejection("CycleLengthOutOfRange", {
  totalWeeks: Schema.Int,
  min: Schema.Int,
  max: Schema.Int,
}) {}
