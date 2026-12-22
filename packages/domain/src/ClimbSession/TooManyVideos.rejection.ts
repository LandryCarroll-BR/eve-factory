import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"

/** The session already keeps as many videos as it may. */
export class TooManyVideos extends Domain.Rejection("TooManyVideos", { max: Schema.Int }) {}
