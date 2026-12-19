import * as Domain from "@alchemy.run/domain"
import { IsoDate, MAX_DAYS_BACK } from "./Periodization.ts"

/**
 * A plan may start at most {@link MAX_DAYS_BACK} days before the day it is set
 * up, so its first cycle always ends in the future: a start further back would
 * roll through every cycle since then at once.
 */
export class StartsTooEarly extends Domain.Rejection("StartsTooEarly", {
  /** The earliest start the plan could have had. */
  earliest: IsoDate,
}) {}
