import * as Domain from "@alchemy.run/domain"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { VideoId } from "./Video.ts"

export class VideoRemoved extends Domain.Event("VideoRemoved", { videoId: VideoId }) {}

/** Take a video off a session. Removing one that isn't there changes nothing. */
export class RemoveVideo extends Domain.Command(
  "RemoveVideo",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId, videoId: VideoId },
    events: [VideoRemoved],
    rejects: [NotYours, NotStarted],
  },
  { description: "Remove a video from a session, open or finished. The stored file is deleted separately." },
) {}
