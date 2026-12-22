import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Schema from "effect/Schema"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Dialog, Form } from "effect/ui/kit"
import { TextAreaField } from "./kit.ts"

/** The longest feedback the server takes, in characters. */
export const MAX_FEEDBACK_LENGTH = 2000

const Tab = Schema.Literals(["Today", "Log", "Plan", "Progress"])

const Filed = Schema.Struct({ number: Schema.Int, url: Schema.String })

export const FeedbackMessage = UiSchema.TaggedEnum({
  Opened: {},
  ClickedCancel: {},
  UpdatedText: { text: Schema.String },
  SubmittedFeedback: {},
  SucceededFeedback: { number: Schema.Int, url: Schema.String },
  FailedFeedback: { reason: Schema.String },
})

type FeedbackMessage = typeof FeedbackMessage.Type

/** `Filed` names the issue the feedback became, for the parent to show. */
export const FeedbackEvents = UiSchema.TaggedEnum({ Closed: {}, Filed: { number: Schema.Int, url: Schema.String } })

/** The one error that is the field's own; the rest come from the server. */
const EMPTY = "Write something first."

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
 * Feedback about the app, in a sheet the parent opens. A short note becomes
 * a public GitHub issue that the software factory works on.
 */
export const Feedback = Html.component({
  name: "Feedback",
  props: Schema.Struct({ tab: Tab, open: Schema.Boolean }),
  model: Schema.Struct({
    text: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  message: FeedbackMessage,
  events: FeedbackEvents,
}).make({
  init: () => ({ text: "", error: null }),
  onPropsChange: (props, previous) => (props.open && !previous.open ? FeedbackMessage.Opened() : undefined),
  update: {
    Opened: ($) => $.evolve({ error: null }),
    ClickedCancel: ($) => $.evolve({ error: null }).emit(FeedbackEvents.Closed()),
    UpdatedText: ($, { text }) => $.evolve({ text }),
    SubmittedFeedback: ($) => {
      const text = $.model.text.trim()
      if (text.length === 0) return $.evolve({ error: EMPTY })
      return $.evolve({ error: null }).run(SendFeedback.make({ text, tab: $.props.tab }))
    },
    SucceededFeedback: ($, { number, url }) =>
      $.evolve({ text: "", error: null }).emit(FeedbackEvents.Filed({ number, url })).emit(FeedbackEvents.Closed()),
    FailedFeedback: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    const sending = h.isRunning(SendFeedback)
    return Dialog(h, {
      key: "sheet",
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => FeedbackMessage.ClickedCancel(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("backdrop")),
            dialog.viewport(h.div.class("sheet-viewport")).children(
              dialog.popup(h.div.class("sheet stack")).children(
                dialog.title(h.h2).children("Send feedback"),
                Form(h, {
                  onEmit: { Submitted: () => FeedbackMessage.SubmittedFeedback() },
                  view: (form) =>
                    form.root(h.form.class("stack")).children(
                      TextAreaField(h, {
                        key: "text",
                        label: "What would make Ascent better?",
                        value: model.text,
                        rows: 4,
                        maxLength: MAX_FEEDBACK_LENGTH,
                        error: model.error === EMPTY ? EMPTY : null,
                        onUpdate: (text) => FeedbackMessage.UpdatedText({ text }),
                      }),
                      h.p.class("muted").children("This becomes a public GitHub issue that the factory works on."),
                      model.error !== null && model.error !== EMPTY && h.p.attr("role", "alert").children(model.error),
                      h.div.class("row actions").children(
                        Button(h, { element: dialog.close(h.button) }).children("Cancel"),
                        Button(h, { props: { type: "submit", disabled: sending } }).class("primary").children(sending ? "Sending…" : "Send"),
                      ),
                    ),
                }),
              ),
            ),
          ),
        ),
    })
  },
}).pipe(Component.provide(SendFeedback.layer))
