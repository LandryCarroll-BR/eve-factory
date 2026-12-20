import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Schema from "effect/Schema"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"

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
  view: (h, model) => {
    const pending = h.isRunning(SendSignIn)
    return h.main.class("signin").children(
      h.form.class("card stack").on("submit", SignInMessage.SubmittedSignIn()).children(
        h.div.class("landscape").attr("aria-hidden", "true"),
        h.h1.class("brand").children("Climb Log"),
        h.p.class("muted").children("Sign in to your training log."),
        h.label.children(
          "Passphrase",
          Input(h, {
            props: { value: model.passphrase },
            onUpdate: ({ value }) => SignInMessage.UpdatedPassphrase({ passphrase: value }),
          }).attr("type", "password").attr("autocomplete", "current-password"),
        ),
        Button(h, { props: { type: "submit", disabled: model.passphrase === "" || pending } })
          .class("primary").children(pending ? "Signing in…" : "Sign in"),
        model.error !== null && h.p.attr("role", "alert").children(model.error),
      ),
    )
  },
}).pipe(Component.provide(SendSignIn.layer))
