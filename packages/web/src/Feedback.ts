import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Schema from "effect/Schema"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"

/** The longest feedback the server takes, in characters. */
export const MAX_FEEDBACK_LENGTH = 2000

const Tab = Schema.Literals(["Today", "Log", "Plan", "Progress"])

const Filed = Schema.Struct({ number: Schema.Int, url: Schema.String })

export const FeedbackMessage = UiSchema.TaggedEnum({
  ClickedOpen: {},
  ClickedCancel: {},
  UpdatedText: { text: Schema.String },
  SubmittedFeedback: {},
  SucceededFeedback: { number: Schema.Int, url: Schema.String },
  FailedFeedback: { reason: Schema.String },
})

type FeedbackMessage = typeof FeedbackMessage.Type

const failed = (reason: string): FeedbackMessage => FeedbackMessage.FailedFeedback({ reason })

/** POST the feedback. The server sends it to the software factory, which files a GitHub issue. */
export class SendFeedback extends Command.Service<SendFeedback>()("climb/SendFeedback", {
  args: { text: Schema.String, tab: Tab },
  success: FeedbackMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient
      return ({ text, tab }) =>
        client
          .execute(HttpClientRequest.post("/api/feedback").pipe(HttpClientRequest.bodyJsonUnsafe({ text, tab })))
          .pipe(
            Effect.flatMap((response) =>
              response.status === 201
                ? response.json.pipe(
                    Effect.flatMap(Schema.decodeUnknownEffect(Filed)),
                    Effect.map((filed): FeedbackMessage => FeedbackMessage.SucceededFeedback(filed)),
                  )
                : Effect.succeed(
                    failed(
                      response.status === 503
                        ? "Feedback isn't set up on this server."
                        : response.status === 401
                          ? "Sign in again to send feedback."
                          : `Couldn't send it (${response.status}). Try again later.`,
                    ),
                  ),
            ),
            Effect.orElseSucceed(() => failed("Couldn't reach the server.")),
          )
    }),
  )
}

/**
 * Feedback about the app, shown at the bottom of each tab. A short note
 * becomes a public GitHub issue that the software factory works on.
 */
export const Feedback = Html.component({
  name: "Feedback",
  props: Schema.Struct({ tab: Tab }),
  model: Schema.Struct({
    open: Schema.Boolean,
    text: Schema.String,
    error: Schema.NullOr(Schema.String),
    filed: Schema.NullOr(Filed),
  }),
  message: FeedbackMessage,
}).make({
  init: () => ({ open: false, text: "", error: null, filed: null }),
  update: {
    ClickedOpen: ($) => $.evolve({ open: true, error: null, filed: null }),
    ClickedCancel: ($) => $.evolve({ open: false, error: null }),
    UpdatedText: ($, { text }) => $.evolve({ text }),
    SubmittedFeedback: ($) => {
      const text = $.model.text.trim()
      if (text.length === 0) return $.evolve({ error: "Write something first." })
      return $.evolve({ error: null }).run(SendFeedback.make({ text, tab: $.props.tab }))
    },
    SucceededFeedback: ($, filed) => $.evolve({ open: false, text: "", error: null, filed }),
    FailedFeedback: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    if (!model.open) {
      return h.div.class("row spread").children(
        model.filed === null
          ? h.span()
          : h.p.attr("role", "status").children(
              "Thanks. Filed as ",
              h.a.attr("href", model.filed.url).attr("target", "_blank").attr("rel", "noopener").children(`#${model.filed.number}`),
              ".",
            ),
        Button(h, { onPress: FeedbackMessage.ClickedOpen() }).class("link").children("Send feedback"),
      )
    }
    const sending = h.isRunning(SendFeedback)
    return h.form.class("card stack").on("submit", FeedbackMessage.SubmittedFeedback()).children(
      h.label.children(
        "What would make Climb Log better?",
        h.textarea
          .attr("rows", "4")
          .attr("maxlength", String(MAX_FEEDBACK_LENGTH))
          .value(model.text)
          .on("input", ({ value }) => FeedbackMessage.UpdatedText({ text: value })),
      ),
      h.p.class("muted").children("This becomes a public GitHub issue that the factory works on."),
      model.error !== null && h.p.attr("role", "alert").children(model.error),
      h.div.class("row").children(
        Button(h, { props: { type: "submit", disabled: sending } }).class("primary").children(sending ? "Sending…" : "Send"),
        Button(h, { onPress: FeedbackMessage.ClickedCancel() }).children("Cancel"),
      ),
    )
  },
}).pipe(Component.provide(SendFeedback.layer))
