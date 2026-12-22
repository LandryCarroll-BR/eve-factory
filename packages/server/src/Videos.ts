import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import type { RuntimeContext } from "alchemy"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { HttpServerRequest } from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Stream from "effect/Stream"
import { climberOf } from "./Session.ts"

/**
 * Climb videos: one R2 bucket per stage. A PR preview's bucket is emptied when
 * its stage is destroyed. Prod's keeps R2's refusal to delete a bucket that
 * still holds objects.
 */
export const ClimbVideos = Cloudflare.R2.Bucket(
  "ClimbVideos",
  Effect.map(Alchemy.Stage, (stage) => ({ forceDestroy: /^pr-\d+$/.test(stage) })),
)

/**
 * The largest upload accepted, in bytes. Cloudflare refuses request bodies over
 * 100 MB, so this stays just under. The app compresses a clip to about 20 MB a
 * minute first.
 */
export const MAX_VIDEO_BYTES = 99_000_000

/** What the app may upload: compressed MP4, or the phone's own file when it can't compress. */
export const VIDEO_TYPES = ["video/mp4", "video/quicktime"] as const

/** Which bytes of a stored video to read. */
export type ByteRange = { readonly offset: number; readonly length?: number } | { readonly suffix: number }

/** A stored video, or the part of it asked for. */
export interface StoredVideo {
  readonly body: Stream.Stream<Uint8Array, VideoStoreError>
  /**
   * The platform's own body, when there is one: handed straight to the
   * Response, the Worker knows its length and sends `Content-Length`, which
   * Safari's `<video>` wants. Read this or `body`, never both.
   */
  readonly readable?: ReadableStream<Uint8Array>
  readonly size: number
  readonly contentType: string
  /** The bytes served, when a range was asked for. */
  readonly served?: { readonly offset: number; readonly length: number }
}

export class VideoStoreError extends Data.TaggedError("VideoStoreError")<{ readonly cause: unknown }> {}

/**
 * Where video files are kept: R2 in the Worker, memory in tests. Its calls need
 * the Worker's `RuntimeContext`, as R2's binding calls do.
 *
 * @effect-expect-leaking RuntimeContext
 */
export class VideoStore extends Context.Service<
  VideoStore,
  {
    readonly put: <E>(
      key: string,
      body: Stream.Stream<Uint8Array, E>,
      options: { readonly contentType: string; readonly contentLength: number },
    ) => Effect.Effect<void, VideoStoreError | E, RuntimeContext>
    readonly get: (key: string, range?: ByteRange) => Effect.Effect<Option.Option<StoredVideo>, VideoStoreError, RuntimeContext>
    readonly delete: (key: string) => Effect.Effect<void, VideoStoreError, RuntimeContext>
    /** Delete every file whose key starts with `prefix`. */
    readonly deletePrefix: (prefix: string) => Effect.Effect<void, VideoStoreError, RuntimeContext>
  }
>()("Climbing/VideoStore") {}

const storeError = (cause: unknown) => new VideoStoreError({ cause })

/** The store on the stage's R2 bucket. Building it binds the bucket to the Worker. */
export const R2VideoStore = Effect.gen(function* () {
  const bucket = yield* Cloudflare.R2.ReadWriteBucket(yield* ClimbVideos)
  return VideoStore.of({
    put: (key, body, { contentType, contentLength }) =>
      bucket
        .put(key, body, { contentLength, httpMetadata: { contentType } })
        .pipe(Effect.mapError((e) => (e instanceof Cloudflare.R2.R2Error ? storeError(e) : e)), Effect.asVoid),
    get: (key, range) =>
      bucket.get(key, range === undefined ? undefined : { range }).pipe(
        Effect.map((object) =>
          Option.map(Option.fromNullishOr(object), (o): StoredVideo => {
            // Worked out from the range asked for: the binding's own \`range\` is set even when none was.
            const served = range === undefined ? undefined : servedOf(range, o.size)
            return {
              body: o.body.pipe(Stream.mapError(storeError)),
              ...(o.readable === undefined ? {} : { readable: o.readable }),
              size: o.size,
              contentType: o.httpMetadata?.contentType ?? "video/mp4",
              ...(served === undefined ? {} : { served }),
            }
          }),
        ),
        Effect.mapError(storeError),
      ),
    delete: (key) => bucket.delete(key).pipe(Effect.mapError(storeError)),
    deletePrefix: (prefix) =>
      Effect.gen(function* () {
        let cursor: string | undefined
        do {
          const page = yield* bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) })
          if (page.objects.length > 0) yield* bucket.delete(page.objects.map((o) => o.key))
          cursor = page.truncated ? page.cursor : undefined
        } while (cursor !== undefined)
      }).pipe(Effect.mapError(storeError)),
  })
})

/** The bytes a range covers in an object of `size` bytes. */
const servedOf = (
  range: { readonly offset?: number; readonly length?: number } | { readonly suffix: number },
  size: number,
): { offset: number; length: number } => {
  if ("suffix" in range) {
    const length = Math.min(range.suffix, size)
    return { offset: size - length, length }
  }
  const offset = Math.min(range.offset ?? 0, size)
  return { offset, length: Math.min(range.length ?? size - offset, size - offset) }
}

/** A store in memory, for tests. */
export const VideoStoreMemory = Layer.sync(VideoStore, () => {
  const files = new Map<string, { bytes: Uint8Array; contentType: string }>()
  return VideoStore.of({
    put: (key, body, { contentType }) =>
      Stream.runCollect(body).pipe(
        Effect.map((chunks) => {
          const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
          let at = 0
          for (const chunk of chunks) {
            bytes.set(chunk, at)
            at += chunk.length
          }
          files.set(key, { bytes, contentType })
        }),
      ),
    get: (key, range) =>
      Effect.sync(() =>
        Option.map(Option.fromNullishOr(files.get(key)), ({ bytes, contentType }): StoredVideo => {
          const served = range === undefined ? undefined : servedOf(range, bytes.length)
          const part = served === undefined ? bytes : bytes.subarray(served.offset, served.offset + served.length)
          return { body: Stream.make(part), size: bytes.length, contentType, ...(served === undefined ? {} : { served }) }
        }),
      ),
    delete: (key) => Effect.sync(() => void files.delete(key)),
    deletePrefix: (prefix) =>
      Effect.sync(() => {
        for (const key of [...files.keys()]) if (key.startsWith(prefix)) files.delete(key)
      }),
  })
})

/** A video id, as the server makes them. Nothing else may name a file. */
const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The longest session id a video may name. */
const MAX_SESSION_ID = 200

/**
 * Where a session's videos live. The key starts with the signed-in climber, so
 * nobody else's request can reach them, then the session, so deleting a
 * session can delete its files without knowing their ids. The session id is
 * percent-encoded, so it holds no `/`.
 */
export const sessionPrefix = (climberId: string, sessionId: string) =>
  `videos/${climberId}/${encodeURIComponent(sessionId)}/`

/** Where one video lives. */
export const videoKey = (climberId: string, sessionId: string, videoId: string) =>
  `${sessionPrefix(climberId, sessionId)}${videoId}`

/** The session and video a path under `/api/videos/` names, or undefined when it names none. */
export const parseVideoPath = (
  path: string,
): { readonly sessionId: string; readonly videoId: string | undefined } | undefined => {
  const [session, videoId, ...rest] = path.slice("/api/videos/".length).split("/")
  if (session === undefined || session === "" || rest.length > 0) return undefined
  if (videoId !== undefined && !VIDEO_ID.test(videoId)) return undefined
  let sessionId: string
  try {
    sessionId = decodeURIComponent(session)
  } catch {
    return undefined
  }
  return sessionId.length === 0 || sessionId.length > MAX_SESSION_ID ? undefined : { sessionId, videoId }
}

/** Read a `Range: bytes=…` header. Undefined when absent or not one range this route serves. */
export const parseRange = (header: string | undefined): ByteRange | undefined => {
  const match = header === undefined ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return undefined
  const [, from = "", to = ""] = match
  if (from === "" && to === "") return undefined
  if (from === "") return { suffix: Number(to) }
  const offset = Number(from)
  if (to === "") return { offset }
  const end = Number(to)
  return end < offset ? undefined : { offset, length: end - offset + 1 }
}

/** Why an upload with these headers is refused, as a status and message, or `null` when it may go on. */
export const uploadProblem = (
  contentType: string,
  contentLength: number,
): { readonly status: number; readonly message: string } | null =>
  !(VIDEO_TYPES as ReadonlyArray<string>).includes(contentType)
    ? { status: 415, message: `Expected ${VIDEO_TYPES.join(" or ")}` }
    : !Number.isInteger(contentLength) || contentLength <= 0
      ? { status: 411, message: "Content-Length required" }
      : contentLength > MAX_VIDEO_BYTES
        ? { status: 413, message: `At most ${MAX_VIDEO_BYTES} bytes` }
        : null

const text = (body: string, status: number) => HttpServerResponse.text(body, { status })

/**
 * `/api/videos`, for the signed-in climber's own videos, by session. The
 * session id is percent-encoded in the path:
 *
 * - `POST /api/videos/<sessionId>` with a video body (`video/mp4` or
 *   `video/quicktime`, at most {@link MAX_VIDEO_BYTES}) stores it and answers
 *   `201 { videoId }`. The app then attaches it with `AttachVideo`.
 * - `GET /api/videos/<sessionId>/<videoId>` serves it, with `Range` support
 *   for `<video>`.
 * - `DELETE /api/videos/<sessionId>/<videoId>` deletes it. The app removes it
 *   from its session with `RemoveVideo` first.
 * - `DELETE /api/videos/<sessionId>` deletes all of a session's files, once
 *   the session is deleted.
 *
 * The route doesn't read the model: a climber can only reach keys under their
 * own id, so naming someone else's session reaches nothing of theirs.
 *
 * The agent token isn't a climber session, so the factory can't reach videos.
 */
export const videosRoute = Effect.gen(function* () {
  const request = yield* HttpServerRequest
  const climber = yield* climberOf(request.headers)
  if (Option.isNone(climber)) return text("Sign in first", 401)
  const store = yield* VideoStore
  const named = parseVideoPath(new URL(request.url, "http://localhost").pathname)
  if (named === undefined) return text("Not Found", 404)
  const { sessionId, videoId } = named
  const { climberId } = climber.value

  if (videoId === undefined) {
    if (request.method === "DELETE") {
      yield* store.deletePrefix(sessionPrefix(climberId, sessionId))
      return HttpServerResponse.empty({ status: 204 })
    }
    if (request.method !== "POST") return HttpServerResponse.empty({ status: 405 })
    const contentType = (request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase()
    const contentLength = Number(request.headers["content-length"] ?? Number.NaN)
    const problem = uploadProblem(contentType, contentLength)
    if (problem !== null) return text(problem.message, problem.status)
    const id = crypto.randomUUID()
    yield* store.put(videoKey(climberId, sessionId, id), request.stream, { contentType, contentLength })
    return yield* HttpServerResponse.json({ videoId: id }, { status: 201 })
  }

  const key = videoKey(climberId, sessionId, videoId)
  if (request.method === "DELETE") {
    yield* store.delete(key)
    return HttpServerResponse.empty({ status: 204 })
  }
  if (request.method !== "GET" && request.method !== "HEAD") return HttpServerResponse.empty({ status: 405 })

  const range = parseRange(request.headers["range"])
  const found = yield* store.get(key, range)
  if (Option.isNone(found)) return text("Not Found", 404)
  const { body, readable, size, contentType, served } = found.value
  const respond = (options: HttpServerResponse.Options) =>
    readable === undefined ? HttpServerResponse.stream(body, options) : HttpServerResponse.raw(readable, options)
  const headers = {
    "accept-ranges": "bytes",
    // The id never names other bytes, so the browser may keep them.
    "cache-control": "private, max-age=31536000, immutable",
  }
  if (served === undefined) {
    return respond({ status: 200, contentType, contentLength: size, headers })
  }
  if (served.length === 0) {
    return HttpServerResponse.empty({ status: 416, headers: { "content-range": `bytes */${size}` } })
  }
  return respond({
    status: 206,
    contentType,
    contentLength: served.length,
    headers: { ...headers, "content-range": `bytes ${served.offset}-${served.offset + served.length - 1}/${size}` },
  })
}).pipe(
  Effect.catchTag("VideoStoreError", (error) =>
    Effect.logWarning("Video store failed", error.cause).pipe(Effect.as(text("Video storage failed", 502))),
  ),
)
