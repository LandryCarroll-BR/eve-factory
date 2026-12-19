import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Schema from "effect/Schema"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

export const SignInMessage = UiSchema.TaggedEnum({
  UpdatedPassphrase: { passphrase: Schema.String },
  SubmittedSignIn: {},
  FailedSignIn: { reason: Schema.String },
})

/** POST the passphrase. On success the server sets the session cookie, and the page reloads signed in. */
export class SendSignIn extends Command.Service<SendSignIn>()("climb/SendSignIn", {
  args: { passphrase: Schema.String },
  success: SignInMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient
      return ({ passphrase }) =>
        client
          .execute(HttpClientRequest.post("/api/session").pipe(HttpClientRequest.bodyJsonUnsafe({ passphrase })))
          .pipe(
            Effect.flatMap((response) =>
              response.status === 200
                ? Effect.sync(() => {
                    location.reload()
                    return SignInMessage.FailedSignIn({ reason: "" })
                  })
                : Effect.succeed(
                    SignInMessage.FailedSignIn({
                      reason: response.status === 401 ? "Wrong passphrase" : `Sign-in failed (${response.status})`,
                    }),
                  ),
            ),
            Effect.orElseSucceed(() => SignInMessage.FailedSignIn({ reason: "Couldn't reach the server" })),
          )
    }),
  )
}

/** The passphrase form, shown when the browser has no valid session. */
export const SignIn = Html.component({
  name: "SignIn",
  model: Schema.Struct({ passphrase: Schema.String, error: Schema.NullOr(Schema.String) }),
  message: SignInMessage,
}).make({
  init: () => ({ passphrase: "", error: null }),
  update: {
    UpdatedPassphrase: ($, { passphrase }) => $.evolve({ passphrase }),
    SubmittedSignIn: ($) => $.evolve({ error: null }).run(SendSignIn.make({ passphrase: $.model.passphrase })),
    FailedSignIn: ($, { reason }) => $.evolve({ error: reason === "" ? null : reason }),
  },
  view: (h, model) =>
    h.form.class("card stack").style({ marginTop: "20vh" }).on("submit", SignInMessage.SubmittedSignIn()).children(
      h.h1("Climb Log"),
      h.label.children(
        "Passphrase",
        h.input
          .attr("type", "password")
          .attr("autocomplete", "current-password")
          .value(model.passphrase)
          .on("input", ({ value }) => SignInMessage.UpdatedPassphrase({ passphrase: value })),
      ),
      h.button
        .class("primary")
        .attr("type", "submit")
        .disabled(model.passphrase === "" || h.isRunning(SendSignIn))
        .children("Sign in"),
      model.error !== null && h.p.attr("role", "alert").children(model.error),
    ),
}).pipe(Component.provide(SendSignIn.layer))
