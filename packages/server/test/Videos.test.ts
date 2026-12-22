import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import { MAX_VIDEO_BYTES, parseRange, parseVideoPath, uploadProblem } from "../src/Videos.ts"
import { AGENT_TOKEN, served, signUp } from "./Served.ts"

const CLIP = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256))

/** A session id as the app makes them: a UUID and a count. */
const SESSION = "0b7e2c1a-4d5f-4a8b-9c3d-2e1f0a9b8c7d:0"
const at = (videoId?: string, session = SESSION) =>
  `/api/videos/${encodeURIComponent(session)}${videoId === undefined ? "" : `/${videoId}`}`

const upload = (body: Uint8Array, headers: Record<string, string>, session = SESSION) =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    client.execute(
      HttpClientRequest.post(at(undefined, session)).pipe(
        HttpClientRequest.setHeaders(headers),
        HttpClientRequest.bodyUint8Array(body, headers["content-type"] ?? "video/mp4"),
      ),
    ),
  )

const request = (method: "GET" | "DELETE", path: string, headers: Record<string, string> = {}) =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    client.execute(HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers))),
  )

it.live("stores a climber's video, serves it whole and by range, and deletes it", () =>
  Effect.gen(function* () {
    const { cookie } = yield* signUp("Sam")
    const posted = yield* upload(CLIP, { cookie, "content-type": "video/mp4" })
    expect(posted.status).toBe(201)
    const { videoId } = (yield* posted.json) as { videoId: string }

    const whole = yield* request("GET", at(videoId), { cookie })
    expect(whole.status).toBe(200)
    expect(whole.headers["content-type"]).toBe("video/mp4")
    expect(whole.headers["accept-ranges"]).toBe("bytes")
    expect(new Uint8Array(yield* whole.arrayBuffer)).toEqual(CLIP)

    const part = yield* request("GET", at(videoId), { cookie, range: "bytes=10-19" })
    expect(part.status).toBe(206)
    expect(part.headers["content-range"]).toBe("bytes 10-19/1000")
    expect(new Uint8Array(yield* part.arrayBuffer)).toEqual(CLIP.subarray(10, 20))

    const tail = yield* request("GET", at(videoId), { cookie, range: "bytes=-100" })
    expect(tail.headers["content-range"]).toBe("bytes 900-999/1000")

    expect((yield* request("DELETE", at(videoId), { cookie })).status).toBe(204)
    expect((yield* request("GET", at(videoId), { cookie })).status).toBe(404)
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it.live("keeps each climber's videos to themselves", () =>
  Effect.gen(function* () {
    const sam = yield* signUp("Sam")
    const alex = yield* signUp("Alex")
    const { videoId } = (yield* (yield* upload(CLIP, { cookie: sam.cookie, "content-type": "video/mp4" })).json) as {
      videoId: string
    }
    expect((yield* request("GET", at(videoId), { cookie: alex.cookie })).status).toBe(404)
    // Alex's delete names Alex's own key, so Sam's video stays.
    expect((yield* request("DELETE", at(videoId), { cookie: alex.cookie })).status).toBe(204)
    expect((yield* request("GET", at(videoId), { cookie: sam.cookie })).status).toBe(200)
    // Ids are the server's UUIDs: nothing else names a key.
    expect((yield* request("GET", `${at()}/..%2F${sam.climberId}`, { cookie: alex.cookie })).status).toBe(404)
    // Alex deleting "Sam's session" deletes under Alex's own id.
    expect((yield* request("DELETE", at(), { cookie: alex.cookie })).status).toBe(204)
    expect((yield* request("GET", at(videoId), { cookie: sam.cookie })).status).toBe(200)
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it.live("deleting a session's videos deletes only that session's", () =>
  Effect.gen(function* () {
    const { cookie } = yield* signUp("Sam")
    const other = "another-session"
    const first = (yield* (yield* upload(CLIP, { cookie, "content-type": "video/mp4" })).json) as { videoId: string }
    const kept = (yield* (yield* upload(CLIP, { cookie, "content-type": "video/mp4" }, other)).json) as { videoId: string }
    expect((yield* request("DELETE", at(), { cookie })).status).toBe(204)
    expect((yield* request("GET", at(first.videoId), { cookie })).status).toBe(404)
    expect((yield* request("GET", at(kept.videoId, other), { cookie })).status).toBe(200)
    // A video is found only under the session it was uploaded to.
    expect((yield* request("GET", at(kept.videoId), { cookie })).status).toBe(404)
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it.live("refuses uploads without a climber session, of the wrong type, or too large", () =>
  Effect.gen(function* () {
    expect((yield* upload(CLIP, { "content-type": "video/mp4" })).status).toBe(401)
    expect((yield* upload(CLIP, { authorization: `Bearer ${AGENT_TOKEN}`, "content-type": "video/mp4" })).status).toBe(401)
    const { cookie } = yield* signUp("Sam")
    expect((yield* upload(CLIP, { cookie, "content-type": "image/png" })).status).toBe(415)
    expect((yield* upload(CLIP, { cookie, "content-type": "video/quicktime" })).status).toBe(201)
    expect((yield* upload(new Uint8Array(0), { cookie, "content-type": "video/mp4" })).status).toBe(411)
    expect((yield* request("GET", at("not-a-video"), { cookie })).status).toBe(404)
    expect((yield* request("GET", "/api/videos", { cookie })).status).toBe(404)
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it("reads the ranges a video element asks for", () => {
  expect(parseRange("bytes=0-")).toEqual({ offset: 0 })
  expect(parseRange("bytes=5-9")).toEqual({ offset: 5, length: 5 })
  expect(parseRange("bytes=-50")).toEqual({ suffix: 50 })
  expect(parseRange("bytes=9-5")).toBeUndefined()
  expect(parseRange("bytes=0-1,4-5")).toBeUndefined()
  expect(parseRange(undefined)).toBeUndefined()
})

it("checks an upload's type and size before reading it", () => {
  expect(uploadProblem("video/mp4", 1000)).toBeNull()
  expect(uploadProblem("video/mp4", MAX_VIDEO_BYTES)).toBeNull()
  expect(uploadProblem("video/mp4", MAX_VIDEO_BYTES + 1)?.status).toBe(413)
  expect(uploadProblem("video/mp4", Number.NaN)?.status).toBe(411)
  expect(uploadProblem("video/webm", 1000)?.status).toBe(415)
})

it("reads the session and video a path names", () => {
  const id = "0b7e2c1a-4d5f-4a8b-9c3d-2e1f0a9b8c7d"
  expect(parseVideoPath("/api/videos/s%3A1")).toEqual({ sessionId: "s:1", videoId: undefined })
  expect(parseVideoPath(`/api/videos/s%3A1/${id}`)).toEqual({ sessionId: "s:1", videoId: id })
  expect(parseVideoPath("/api/videos/a%2Fb")).toEqual({ sessionId: "a/b", videoId: undefined })
  expect(parseVideoPath("/api/videos/s/not-a-uuid")).toBeUndefined()
  expect(parseVideoPath(`/api/videos/s/${id}/more`)).toBeUndefined()
  expect(parseVideoPath("/api/videos/")).toBeUndefined()
  expect(parseVideoPath("/api/videos/%E0%A4%A")).toBeUndefined()
})
