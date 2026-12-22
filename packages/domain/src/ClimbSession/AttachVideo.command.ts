import * as Domain from "@alchemy.run/domain"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { ClimbSessionId } from "./ClimbSession.id.ts"
import { NotStarted } from "./NotStarted.rejection.ts"
import { TooManyVideos } from "./TooManyVideos.rejection.ts"
import { UnknownProblem } from "./UnknownProblem.rejection.ts"
import { Video } from "./Video.ts"

export class VideoAttached extends Domain.Event("VideoAttached", { video: Video }) {}

/** Attach an uploaded video to a session, or to one of its problems. Open and finished sessions both take videos. */
export class AttachVideo extends Domain.Command(
  "AttachVideo",
  {
    middleware: [SignedIn],
    input: { sessionId: ClimbSessionId, video: Video },
    events: [VideoAttached],
    rejects: [NotYours, NotStarted, UnknownProblem, TooManyVideos],
  },
  {
    description:
      "Attach a video, already uploaded to /api/videos, to a session (open or finished). Give `problemId` to attach it to one logged problem, or leave it out for the whole session. Attaching the same video id again replaces it.",
  },
) {}
