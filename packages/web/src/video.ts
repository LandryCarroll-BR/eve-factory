import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"

/** The largest file the server takes (`MAX_VIDEO_BYTES` in the server's Videos.ts). */
export const MAX_UPLOAD_BYTES = 99_000_000

/** The shorter side of a compressed clip, in pixels: 720p. */
const SHORT_SIDE = 720
/** The compressed clip's video bitrate: about 20 MB a minute with its audio. */
const VIDEO_BITRATE = 2_500_000

/** Sending a video failed: it couldn't be read, compressed or uploaded. */
export class VideoError extends Data.TaggedError("VideoError")<{ readonly message: string }> {}

/** How far sending one video has got. `fraction` runs from 0 to 1. */
export type SendStep =
  | { readonly _tag: "Compressing"; readonly fraction: number }
  | { readonly _tag: "Uploading"; readonly fraction: number }
  | { readonly _tag: "Sent"; readonly videoId: string; readonly seconds: number; readonly bytes: number }

/** The video calls the app makes. */
export interface VideoClientShape {
  /** Compress a clip from the phone and upload it to the session's videos, reporting progress. */
  readonly send: (sessionId: string, file: File) => Stream.Stream<SendStep, VideoError>
  /** Delete an uploaded video's file. */
  readonly remove: (sessionId: string, videoId: string) => Effect.Effect<void, VideoError>
  /** Delete every file of a deleted session. */
  readonly removeSession: (sessionId: string) => Effect.Effect<void, VideoError>
}

/** Where a session's videos live, or one of them. */
export const videoUrl = (sessionId: string, videoId?: string) =>
  `/api/videos/${encodeURIComponent(sessionId)}${videoId === undefined ? "" : `/${videoId}`}`

/** A compressed clip, or the original when the browser can't compress it. */
interface Prepared {
  readonly blob: Blob
  readonly contentType: string
  readonly seconds: number
}

/** Even pixel counts, as H.264 needs, scaled so the shorter side is at most {@link SHORT_SIDE}. */
const fitted = (width: number, height: number) => {
  const scale = Math.min(1, SHORT_SIDE / Math.min(width, height))
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2)
  return { width: even(width), height: even(height) }
}

/** The phone's file as it is, when it is small enough to send without compressing. */
const original = (file: File, seconds: number, why: string): Prepared => {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new VideoError({ message: `${why}, and the clip is too large to send as it is. Try a shorter clip.` })
  }
  const contentType = file.type === "video/quicktime" ? "video/quicktime" : "video/mp4"
  return { blob: file, contentType, seconds }
}

/**
 * Compress a clip to 720p H.264 at about 2.5 Mbps with mediabunny (WebCodecs),
 * loaded only when a clip is sent. Audio is copied when the phone's track fits
 * MP4 (it is AAC on phones), so only the video is re-encoded. Without WebCodecs,
 * or when the clip can't be converted, the original goes if it's small enough.
 */
const compress = async (file: File, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<Prepared> => {
  const mb = await import("mediabunny")
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  const seconds = await input.computeDuration().catch(() => 0)
  if (typeof VideoEncoder === "undefined" || !(await mb.canEncodeVideo("avc"))) {
    return original(file, seconds, "This browser can't compress video")
  }
  const track = await input.getPrimaryVideoTrack()
  if (track === null) throw new VideoError({ message: "That file has no video." })
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() })
  const conversion = await mb.Conversion.init({
    input,
    output,
    tracks: "primary",
    video: {
      ...fitted(track.displayWidth, track.displayHeight),
      fit: "contain",
      codec: "avc",
      bitrate: VIDEO_BITRATE,
      hardwareAcceleration: "prefer-hardware",
      forceTranscode: true,
    },
    showWarnings: false,
  })
  if (!conversion.isValid) return original(file, seconds, "This clip can't be compressed here")
  signal.addEventListener("abort", () => void conversion.cancel())
  conversion.onProgress = onProgress
  await conversion.execute()
  const buffer = output.target.buffer
  if (buffer === null) throw new VideoError({ message: "Compressing the clip failed." })
  // A clip already smaller than its compressed copy goes as it is.
  if (buffer.byteLength >= file.size && file.size <= MAX_UPLOAD_BYTES) return original(file, seconds, "")
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new VideoError({ message: "Even compressed, that clip is over 99 MB. Try one under about 5 minutes." })
  }
  return { blob: new Blob([buffer], { type: "video/mp4" }), contentType: "video/mp4", seconds }
}

/** POST a clip to the session's videos with XMLHttpRequest, which reports upload progress (fetch doesn't). */
const upload = (sessionId: string, prepared: Prepared, signal: AbortSignal, onProgress: (fraction: number) => void) =>
  new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", videoUrl(sessionId))
    xhr.setRequestHeader("content-type", prepared.contentType)
    xhr.responseType = "json"
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => {
      const body = xhr.response as { videoId?: unknown } | null
      if (xhr.status === 201 && typeof body?.videoId === "string") resolve(body.videoId)
      else reject(new VideoError({ message: xhr.status === 413 ? "That clip is too large to upload." : `Upload failed (${xhr.status}).` }))
    }
    xhr.onerror = () => reject(new VideoError({ message: "Couldn't reach the server. Check the connection and try again." }))
    signal.addEventListener("abort", () => xhr.abort())
    xhr.send(prepared.blob)
  })

const asVideoError = (cause: unknown) =>
  cause instanceof VideoError
    ? cause
    : new VideoError({ message: cause instanceof Error && cause.message ? `Couldn't send the clip: ${cause.message}` : "Couldn't send the clip." })

/** The browser's client: compress here, then upload to the page's own origin. */
const browserClient = (): VideoClientShape => ({
  send: (sessionId, file) =>
    Stream.callback<SendStep, VideoError>((queue) =>
      Effect.gen(function* () {
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (c) => Effect.sync(() => c.abort()),
        )
        const step = (s: SendStep) => void Queue.offerUnsafe(queue, s)
        yield* Effect.tryPromise({
          try: async () => {
            step({ _tag: "Compressing", fraction: 0 })
            const prepared = await compress(file, controller.signal, (fraction) => step({ _tag: "Compressing", fraction }))
            step({ _tag: "Uploading", fraction: 0 })
            const videoId = await upload(sessionId, prepared, controller.signal, (fraction) => step({ _tag: "Uploading", fraction }))
            step({ _tag: "Sent", videoId, seconds: prepared.seconds, bytes: prepared.blob.size })
          },
          catch: asVideoError,
        }).pipe(
          Effect.matchEffect({
            onSuccess: () => Queue.end(queue),
            onFailure: (error) => Queue.fail(queue, error),
          }),
        )
      }),
      { strategy: "sliding", bufferSize: 16 },
    ),
  remove: (sessionId, videoId) => deleteAt(videoUrl(sessionId, videoId)),
  removeSession: (sessionId) => deleteAt(videoUrl(sessionId)),
})

const deleteAt = (url: string) =>
  Effect.tryPromise({
    try: () => fetch(url, { method: "DELETE" }),
    catch: () => new VideoError({ message: "Couldn't reach the server." }),
  }).pipe(
    Effect.flatMap((response) =>
      response.ok ? Effect.void : Effect.fail(new VideoError({ message: `Delete failed (${response.status}).` })),
    ),
  )

/**
 * The app's video client. The default compresses in the browser and talks to
 * the page's origin; tests provide their own, so no component reaches the
 * network or WebCodecs on its own.
 */
export const VideoClient = Context.Reference<VideoClientShape>("climb/VideoClient", { defaultValue: browserClient })
