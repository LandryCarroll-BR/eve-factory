import * as Schema from "effect/Schema"
import { ProblemId } from "./Problem.ts"

/** The most videos one session keeps. */
export const MAX_VIDEOS = 30

/** Names a video. The server makes it when the upload is stored, and it names the stored file. */
export const VideoId = Schema.String.pipe(Schema.brand("VideoId"))
export type VideoId = typeof VideoId.Type

/** A clip of a climb, stored outside the model. Absent `problemId` means it belongs to the whole session. */
export const Video = Schema.Struct({
  videoId: VideoId,
  problemId: Schema.optionalKey(ProblemId),
  /** Length in seconds. */
  seconds: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Stored size in bytes. */
  bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type Video = typeof Video.Type
