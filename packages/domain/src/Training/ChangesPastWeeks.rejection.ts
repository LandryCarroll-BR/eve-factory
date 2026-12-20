import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"

/**
 * A revision would change the phase of a week that is already done. Finished
 * weeks keep their phase: the current phase can't be cut below the weeks
 * already trained in it, though the current week may change.
 */
export class ChangesPastWeeks extends Domain.Rejection("ChangesPastWeeks", {
  /** The first week (1-based) whose phase may still change. */
  firstEditableWeek: Schema.Int,
}) {}
