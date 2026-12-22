import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { ProblemId } from "@climb/domain/ClimbSession/Problem"
import { Video, VideoId } from "@climb/domain/ClimbSession/Video"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { Command, UiSchema } from "effect/ui"
import { Html, HtmlFiles } from "effect/ui/html"
import { Button, Dialog, Menu } from "effect/ui/kit"
import { ClimbingUI } from "./Climbing.ts"
import { describeFailure } from "./format.ts"
import { VideoClient, videoUrl } from "./video.ts"

const Phase = Schema.Literals(["Compressing", "Uploading", "Attaching"])

export const ClipsMessage = UiSchema.TaggedEnum({
  // A `File` isn't plain data: a message carries it to `update`, never the model.
  ChoseFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  Progressed: { phase: Phase, fraction: Schema.Finite },
  Sent: { videoId: Schema.String, seconds: Schema.Finite, bytes: Schema.Int },
  Attached: {},
  Failed: { reason: Schema.String },
  ClickedCancel: {},
  OpenedMenu: {},
  ClosedMenu: {},
  PickedMenuItem: { value: Schema.String },
  OpenedPlayer: { videoId: VideoId },
  ClosedPlayer: {},
  ClickedRemove: { videoId: VideoId },
  ClickedKeep: {},
  ClickedConfirmRemove: { videoId: VideoId },
  Removed: { videoId: VideoId },
  Deleted: {},
})
export type ClipsMessage = typeof ClipsMessage.Type

/** `RequestedRemoveProblem`: the problem's ⋯ menu asked to remove it; the parent owns that. */
export const ClipsEvents = UiSchema.TaggedEnum({ RequestedRemoveProblem: {} })

/**
 * Compress and upload one clip, as a stream of progress messages ending in
 * `Sent` or `Failed`. `switch`: choosing another clip stops the one running.
 */
export const SendVideo = Command.make(
  "climb/SendVideo",
  { args: { sessionId: Schema.String, file: Schema.instanceOf(File) }, stream: true, mode: "switch" },
  ({ sessionId, file }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const client = yield* VideoClient
        return client.send(sessionId, file).pipe(
          Stream.map((step) =>
            step._tag === "Sent"
              ? ClipsMessage.Sent({ videoId: step.videoId, seconds: step.seconds, bytes: step.bytes })
              : ClipsMessage.Progressed({ phase: step._tag, fraction: step.fraction }),
          ),
          Stream.catch((error) => Stream.succeed(ClipsMessage.Failed({ reason: error.message }))),
        )
      }),
    ),
)

/**
 * Delete video files: some of a session's, or all of them when `videoIds` is
 * `null`. Best effort: a file left behind costs storage, not correctness.
 */
export const deleteVideoFiles = (sessionId: string, videoIds: ReadonlyArray<string> | null) =>
  Effect.gen(function* () {
    const client = yield* VideoClient
    if (videoIds === null) return yield* client.removeSession(sessionId)
    yield* Effect.forEach(videoIds, (videoId) => client.remove(sessionId, videoId), { discard: true })
  }).pipe(Effect.ignore)

const DeleteVideo = Command.make(
  "climb/DeleteVideo",
  { args: { sessionId: Schema.String, videoId: Schema.String } },
  ({ sessionId, videoId }) => deleteVideoFiles(sessionId, [videoId]).pipe(Effect.as(ClipsMessage.Deleted())),
)

const PHASE_LABELS: Record<typeof Phase.Type, string> = {
  Compressing: "Compressing",
  Uploading: "Uploading",
  Attaching: "Saving",
}

/** A clip's length as `m:ss`. */
export const clipLength = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

const MENU_LABELS = { video: "Add video", remove: "Remove problem" } as const
type MenuValue = keyof typeof MENU_LABELS


/**
 * The videos of one problem, or of a finished session, as square thumbnails
 * that open a player. A problem adds clips from its ⋯ menu, which can also
 * remove the problem (`removable`). A session lays its clips in a strip that
 * ends in a large "Add video" tile. The clip is compressed and uploaded here,
 * then attached with `AttachVideo`; the parent's live view of the session
 * brings it back in `videos`.
 */
export const Clips = Html.component({
  name: "Clips",
  props: Schema.Struct({
    sessionId: ClimbSessionId,
    /** The problem the clips are of, or `null` for the whole session. */
    problemId: Schema.NullOr(ProblemId),
    videos: Schema.Array(Video),
    /** What the clips are of, for labels: "V4 flash", "this session". */
    label: Schema.String,
    /** A problem's ⋯ menu offers "Remove problem": only while its session is open. */
    removable: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({
    phase: Schema.NullOr(Phase),
    fraction: Schema.Finite,
    error: Schema.NullOr(Schema.String),
    menuOpen: Schema.Boolean,
    /** The clip open in the player. */
    playing: Schema.NullOr(VideoId),
    /** The clip whose removal waits for a second tap. */
    confirming: Schema.NullOr(VideoId),
  }),
  message: ClipsMessage,
  events: ClipsEvents,
}).make({
  init: () => ({ phase: null, fraction: 0, error: null, menuOpen: false, playing: null, confirming: null }),
  update: {
    ChoseFiles: ($, { files: [file] }) =>
      file === undefined
        ? $.model
        : $.evolve({ phase: "Compressing", fraction: 0, error: null, confirming: null }).run(SendVideo.make({ sessionId: $.props.sessionId, file })),
    Progressed: ($, { phase, fraction }) => $.evolve({ phase, fraction }),
    Sent: ($, { videoId, seconds, bytes }) => {
      const video: Video = {
        videoId: VideoId.make(videoId),
        ...($.props.problemId === null ? {} : { problemId: $.props.problemId }),
        seconds,
        bytes,
      }
      return $.evolve({ phase: "Attaching", fraction: 1 }).run(
        ClimbingUI.AttachVideo.make({ input: { sessionId: $.props.sessionId, video } }).pipe(
          Command.match({
            onSuccess: () => ClipsMessage.Attached(),
            onFailure: (failure) => ClipsMessage.Failed({ reason: describeFailure(failure) }),
          }),
        ),
      )
    },
    Attached: ($) => $.evolve({ phase: null, fraction: 0 }),
    Failed: ($, { reason }) => $.evolve({ phase: null, fraction: 0, error: reason }),
    ClickedCancel: ($) => $.evolve({ phase: null, fraction: 0 }).run(Command.interrupt(SendVideo)),
    OpenedMenu: ($) => $.evolve({ menuOpen: true }),
    ClosedMenu: ($) => $.evolve({ menuOpen: false }),
    PickedMenuItem: ($, { value }) => {
      const next = $.evolve({ menuOpen: false, error: null })
      if (value === "remove") return next.emit(ClipsEvents.RequestedRemoveProblem())
      // The pick runs within the tap on the item, so the browser opens the picker.
      return next.run(
        HtmlFiles.pick(({ opened, files }) => ClipsMessage.ChoseFiles({ files: opened ? files : [] }), { accept: ["video/*"] }),
      )
    },
    OpenedPlayer: ($, { videoId }) => $.evolve({ playing: videoId, confirming: null, error: null }),
    ClosedPlayer: ($) => $.evolve({ playing: null, confirming: null }),
    ClickedRemove: ($, { videoId }) => $.evolve({ confirming: videoId, error: null }),
    ClickedKeep: ($) => $.evolve({ confirming: null }),
    ClickedConfirmRemove: ($, { videoId }) =>
      $.evolve({ confirming: null, playing: null }).run(
        ClimbingUI.RemoveVideo.make({ input: { sessionId: $.props.sessionId, videoId } }).pipe(
          Command.match({
            onSuccess: () => ClipsMessage.Removed({ videoId }),
            onFailure: (failure) => ClipsMessage.Failed({ reason: describeFailure(failure) }),
          }),
        ),
      ),
    Removed: ($, { videoId }) => $.run(DeleteVideo.make({ sessionId: $.props.sessionId, videoId })),
    Deleted: ($) => $.model,
  },
  view: (h, model) => {
    const { videos, label, sessionId } = h.props
    const session = h.props.problemId === null
    const busy = model.phase !== null
    const percent = model.phase === "Attaching" ? "…" : ` ${Math.round(model.fraction * 100)}%`

    /** A square of the clip's first frame; tapping it opens the player. */
    const thumb = (video: Video, i: number) =>
      h.li.key(video.videoId).children(
        Button(h, { onPress: ClipsMessage.OpenedPlayer({ videoId: video.videoId }) })
          .class("clip-thumb")
          .attr("aria-label", `Play video ${i + 1} of ${label}, ${clipLength(video.seconds)}`)
          .children(
            h.video.attrs({
              src: `${videoUrl(sessionId, video.videoId)}#t=0.1`,
              muted: "",
              playsinline: "",
              preload: "metadata",
              "aria-hidden": "true",
              tabindex: "-1",
            }),
            h.span.class("clip-play icon Play").attr("aria-hidden", "true"),
            h.span.class("clip-length").children(clipLength(video.seconds)),
          ),
      )

    const progress = (tile: boolean) =>
      h.div.class(tile ? "clip-tile clip-progress" : "clip-progress").attr("role", "status").children(
        h.span.children(`${PHASE_LABELS[model.phase!]}${percent}`),
        h.span.class("muted").children("Keep this page open"),
        model.phase !== "Attaching" &&
          Button(h, { onPress: ClipsMessage.ClickedCancel() }).class("link").children("Cancel"),
      )

    const playingIndex = videos.findIndex((v) => v.videoId === model.playing)
    const playing = playingIndex === -1 ? null : videos[playingIndex]!
    const player = Dialog(h, {
      key: "player",
      props: { open: playing !== null },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => ClipsMessage.ClosedPlayer(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.children(
          playing !== null &&
            dialog.portal(h.div)?.children(
              dialog.backdrop(h.div.class("backdrop player-backdrop")),
              dialog.viewport(h.div.class("sheet-viewport center")).children(
                dialog.popup(h.div.class("clip-player stack")).children(
                  dialog.title(h.h2.class("sr-only")).children(`Video ${playingIndex + 1} of ${label}`),
                  h.video.key(playing.videoId).attrs({
                    src: videoUrl(sessionId, playing.videoId),
                    controls: "",
                    autoplay: "",
                    playsinline: "",
                    preload: "auto",
                    "aria-label": `Video ${playingIndex + 1} of ${label}, ${clipLength(playing.seconds)}`,
                  }),
                  model.confirming === playing.videoId
                    ? h.div.class("row actions").children(
                        h.span.class("muted").children("Delete this video?"),
                        Button(h, { onPress: ClipsMessage.ClickedKeep() }).children("Keep"),
                        Button(h, { onPress: ClipsMessage.ClickedConfirmRemove({ videoId: playing.videoId }) })
                          .class("danger-fill").children("Delete"),
                      )
                    : h.div.class("row actions").children(
                        Button(h, { onPress: ClipsMessage.ClickedRemove({ videoId: playing.videoId }) })
                          .class("danger").children("Delete"),
                        Button(h, { element: dialog.close(h.button) }).children("Close"),
                      ),
                ),
              ),
            ),
        ),
    })

    const error = model.error !== null && h.p.class("clip-error").attr("role", "alert").children(model.error)

    if (session) {
      // Once a clip is in, the add tile is a square like the thumbs; before that it fills the row.
      const slot = videos.length > 0 ? "clip-tile-slot clip-tile-slot--square" : "clip-tile-slot"
      return h.div.class("clips clips--session").children(
        h.ul.class("clip-strip clip-strip--session").attr("aria-label", `Videos of ${label}`).children(
          ...videos.map(thumb),
          busy
            ? h.li.key("progress").class(slot).children(progress(true))
            : // A label around a hidden file input is the button: the phone offers its camera or library.
              h.li.key("add").class(slot).children(
                h.label.class("clip-tile clip-add-tile").children(
                  h.span.class("icon Video").attr("aria-hidden", "true"),
                  h.span.children("Add video"),
                  h.input
                    .attrs({ type: "file", accept: "video/*", "aria-label": `Add a video of ${label}` })
                    .class("visually-hidden")
                    .value("")
                    .on("change", ({ files }) => ClipsMessage.ChoseFiles({ files })),
                ),
              ),
        ),
        error,
        player,
      )
    }

    const values: ReadonlyArray<MenuValue> = h.props.removable === true ? ["video", "remove"] : ["video"]
    const menu = Menu(h, {
      key: "menu",
      props: {
        open: model.menuOpen,
        items: values.map((value) => ({ value, label: MENU_LABELS[value] })),
        align: "end",
      },
      onEmit: {
        RequestedOpen: () => ClipsMessage.OpenedMenu(),
        RequestedClose: () => ClipsMessage.ClosedMenu(),
        Picked: ({ value }) => ClipsMessage.PickedMenuItem({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div.class("clip-menu").children(
          menu.trigger({ element: h.button.class("icon-btn").attr("aria-label", `Actions for ${label}`) }).children("⋯"),
          menu.positioner(h.div.class("menu-positioner")).children(
            menu.popup(h.div.class("menu")).children(
              ...values.map((value) =>
                menu.item({ element: h.div.class("menu-item", value === "remove" && "danger"), value }).children(MENU_LABELS[value]),
              ),
            ),
          ),
        ),
    })
    return h.div.class("clips clips--problem").children(
      menu,
      videos.length > 0 &&
        h.ul.class("clip-strip clip-strip--problem").attr("aria-label", `Videos of ${label}`).children(...videos.map(thumb)),
      busy && progress(false),
      error,
      player,
    )
  },
})
