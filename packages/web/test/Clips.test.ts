import * as Domain from "@alchemy.run/domain"
import { climber } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { ProblemId } from "@climb/domain/ClimbSession/Problem"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SignedIn } from "@climb/domain/SignedIn.middleware"
import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Stream from "effect/Stream"
import { Component } from "effect/ui"
import { HtmlLocator, HtmlPlay, TestFiles } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { clipLength } from "../src/Clips.ts"
import { ClimbingUI } from "../src/Climbing.ts"
import { LogSession } from "../src/LogSession.ts"
import { Recap } from "../src/Recap.ts"
import { type SendStep, VideoClient, type VideoClientShape, VideoError } from "../src/video.ts"

/** The whole model in memory, with every call signed in as the climber. */
const Client = ClimberApi.layerClientInProcess.pipe(
  Layer.provide(
    Layer.merge(
      Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory)),
      Layer.succeed(SignedIn, (effect) => Effect.provideService(effect, CurrentActor, climber("me"))),
    ),
  ),
)

const climberId = ClimberId.make("me")
const sessionId = ClimbSessionId.make("s-1")
const flash = { problemId: ProblemId.make("p-1"), grade: "V4", attempts: 1, outcome: "Flash", styles: [] } as const
const clip = new File([new Uint8Array(16)], "IMG_0001.MOV", { type: "video/quicktime" })

/** A video client that sends every clip as `steps` (by default, a compressed 12-second clip), recording its calls. */
const fakeVideos = (steps?: (n: number) => Stream.Stream<SendStep, VideoError>) => {
  const sent: Array<{ sessionId: string; name: string }> = []
  const removed: Array<string> = []
  let n = 0
  const client: VideoClientShape = {
    send: (session, file) => {
      sent.push({ sessionId: session, name: file.name })
      n += 1
      return steps?.(n) ??
        Stream.make<Array<SendStep>>(
          { _tag: "Compressing", fraction: 0.5 },
          { _tag: "Uploading", fraction: 1 },
          { _tag: "Sent", videoId: `00000000-0000-4000-8000-00000000000${n}`, seconds: 12, bytes: 4_000_000 },
        )
    },
    remove: (session, videoId) => Effect.sync(() => void removed.push(`${session}/${videoId}`)),
    removeSession: (session) => Effect.sync(() => void removed.push(`${session}/*`)),
  }
  return { sent, removed, layer: Layer.succeed(VideoClient, client) }
}

const button = (name: string | RegExp) => HtmlLocator.role("button", { name })

const mountLog = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  return yield* HtmlPlay.make(
    LogSession.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
    { sessionId, seed: "test", planned: null, sheet: false, finishing: false, circuitSheet: false },
  )
})

const videosOfSession = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  return (yield* client.ClimbSessionDetail.get(sessionId))?.videos ?? []
})

const menuItem = (name: string) => HtmlLocator.role("menuitem", { name })

const mountRecap = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  return yield* HtmlPlay.make(
    Recap.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
    { sessionId, dashboard: null },
  )
})

it.live("adds a clip to a logged problem from its ⋯ menu, plays it, and deletes it", () => {
  const videos = fakeVideos()
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    const play = yield* mountLog

    yield* play.click(button("Actions for V4 flash"))
    yield* play.click(menuItem("Add video"))
    yield* TestFiles.choose([clip])
    const thumb = button(`Play video 1 of V4 flash, ${clipLength(12)}`)
    yield* play.expect(thumb).toExist()
    expect(videos.sent).toEqual([{ sessionId: "s-1", name: "IMG_0001.MOV" }])
    expect(yield* videosOfSession).toEqual([
      { videoId: "00000000-0000-4000-8000-000000000001", problemId: "p-1", seconds: 12, bytes: 4_000_000 },
    ])

    // The thumbnail opens a player of the whole clip.
    yield* play.click(thumb)
    const player = HtmlLocator.label(`Video 1 of V4 flash, ${clipLength(12)}`)
    yield* play.expect(player).toHaveAttribute("src", "/api/videos/s-1/00000000-0000-4000-8000-000000000001")

    // Deleting asks once more, then deletes the clip and its file.
    yield* play.click(button("Delete"))
    yield* play.click(button("Keep"))
    yield* play.expect(player).toExist()
    yield* play.click(button("Delete"))
    yield* play.click(button("Delete"))
    yield* play.expect(thumb).toHaveCount(0)
    yield* play.expect(player).toHaveCount(0)
    expect(yield* videosOfSession).toEqual([])
    expect(videos.removed).toEqual(["s-1/00000000-0000-4000-8000-000000000001"])
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), TestFiles.layer, videos.layer)))
})

it.live("dismissing the picker sends nothing", () => {
  const videos = fakeVideos()
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    const play = yield* mountLog
    yield* play.click(button("Actions for V4 flash"))
    yield* play.click(menuItem("Add video"))
    yield* TestFiles.dismiss
    yield* play.expect(button("Actions for V4 flash")).toExist()
    expect(videos.sent).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), TestFiles.layer, videos.layer)))
})

it.live("an open session offers no session videos", () => {
  const videos = fakeVideos()
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    const play = yield* mountLog
    yield* play.expect(HtmlLocator.label("Add a video of this session")).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("list", { name: "Videos of this session" })).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), videos.layer)))
})

it.live("says why a clip couldn't be sent, and attaches nothing", () => {
  const videos = fakeVideos(() =>
    Stream.make<Array<SendStep>>({ _tag: "Compressing", fraction: 0.2 }).pipe(
      Stream.concat(Stream.fail(new VideoError({ message: "That clip is too large to upload." }))),
    ),
  )
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    const play = yield* mountLog
    yield* play.click(button("Actions for V4 flash"))
    yield* play.click(menuItem("Add video"))
    yield* TestFiles.choose([clip])
    yield* play.expect(HtmlLocator.role("alert")).toHaveText("That clip is too large to upload.")
    // The menu is still there, so the climber can try another clip.
    yield* play.expect(button("Actions for V4 flash")).toExist()
    expect(yield* videosOfSession).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), TestFiles.layer, videos.layer)))
})

it.live("removing a problem from its ⋯ menu deletes its clips' files", () => {
  const videos = fakeVideos()
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    const play = yield* mountLog
    yield* play.click(button("Actions for V4 flash"))
    yield* play.click(menuItem("Add video"))
    yield* TestFiles.choose([clip])
    yield* play.expect(button(/^Play video 1 of V4 flash/)).toExist()
    yield* play.click(button("Actions for V4 flash"))
    yield* play.click(menuItem("Remove problem"))
    yield* play.expect(button("Actions for V4 flash")).toHaveCount(0)
    expect(videos.removed).toEqual(["s-1/00000000-0000-4000-8000-000000000001"])
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), TestFiles.layer, videos.layer)))
})

it.live("a finished session's recap takes session videos from its Add video tile", () => {
  const videos = fakeVideos()
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
    const play = yield* mountRecap
    yield* play.expect(HtmlLocator.role("region", { name: "Media" })).toExist()
    yield* play.change(HtmlLocator.label("Add a video of this session"), { files: [clip] })
    yield* play.expect(button(`Play video 1 of this session, ${clipLength(12)}`)).toExist()
    expect((yield* videosOfSession).map((v) => v.problemId)).toEqual([undefined])
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), videos.layer)))
})

it.live("a finished session's problems add clips from their ⋯ menu, which can't remove them", () => {
  const videos = fakeVideos()
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.LogProblem({ sessionId, problem: flash })
    yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
    const play = yield* mountRecap
    yield* play.click(button("Actions for V4 flash"))
    yield* play.expect(HtmlLocator.role("menuitem")).toHaveCount(1)
    yield* play.click(menuItem("Add video"))
    yield* TestFiles.choose([clip])
    yield* play.expect(button(/^Play video 1 of V4 flash/)).toExist()
    expect((yield* videosOfSession).map((v) => v.problemId)).toEqual(["p-1"])
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), TestFiles.layer, videos.layer)))
})

it("shows a clip's length as m:ss", () => {
  expect(clipLength(0)).toBe("0:00")
  expect(clipLength(12.4)).toBe("0:12")
  expect(clipLength(75)).toBe("1:15")
})
