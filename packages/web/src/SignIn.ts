import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Input } from "effect/ui/kit"
import { AuthClient } from "./auth.ts"

const Mode = Schema.Literals(["SignIn", "SignUp"])
type Mode = typeof Mode.Type

export const SignInMessage = UiSchema.TaggedEnum({
  ClickedSwitchMode: {},
  UpdatedName: { name: Schema.String },
  UpdatedEmail: { email: Schema.String },
  UpdatedPassword: { password: Schema.String },
  SubmittedSignIn: {},
  FailedSignIn: { reason: Schema.String },
})

/**
 * Sign in, or create an account, with Better Auth. On success Better Auth sets
 * its session cookie, and the page reloads signed in.
 */
export class SendSignIn extends Command.Service<SendSignIn>()("climb/SendSignIn", {
  args: { mode: Mode, name: Schema.String, email: Schema.String, password: Schema.String },
  success: SignInMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* AuthClient
      return ({ mode, name, email, password }) =>
        (mode === "SignIn" ? auth.signIn({ email, password }) : auth.signUp({ name, email, password })).pipe(
          Effect.flatMap(() =>
            Effect.sync(() => {
              location.reload()
              return SignInMessage.FailedSignIn({ reason: "" })
            }),
          ),
          Effect.catch((error) => Effect.succeed(SignInMessage.FailedSignIn({ reason: error.message }))),
        )
    }),
  )
}

const copy: Record<Mode, { title: string; submit: string; pending: string; switchTo: string }> = {
  SignIn: { title: "Sign in to your training log.", submit: "Sign in", pending: "Signing in…", switchTo: "Create an account" },
  SignUp: { title: "Create an account to start your training log.", submit: "Create account", pending: "Creating account…", switchTo: "I have an account" },
}

/** Sign in, or create an account, shown when the browser has no session. */
export const SignIn = Html.component({
  name: "SignIn",
  model: Schema.Struct({
    mode: Mode,
    name: Schema.String,
    email: Schema.String,
    password: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  message: SignInMessage,
}).make({
  init: () => ({ mode: "SignIn" as Mode, name: "", email: "", password: "", error: null }),
  update: {
    ClickedSwitchMode: ($) => $.evolve({ mode: $.model.mode === "SignIn" ? "SignUp" : "SignIn", error: null }),
    UpdatedName: ($, { name }) => $.evolve({ name }),
    UpdatedEmail: ($, { email }) => $.evolve({ email }),
    UpdatedPassword: ($, { password }) => $.evolve({ password }),
    SubmittedSignIn: ($) => {
      const { mode, name, email, password } = $.model
      return $.evolve({ error: null }).run(SendSignIn.make({ mode, name: name.trim(), email: email.trim(), password }))
    },
    FailedSignIn: ($, { reason }) => $.evolve({ error: reason === "" ? null : reason }),
  },
  view: (h, model) => {
    const pending = h.isRunning(SendSignIn)
    const signingUp = model.mode === "SignUp"
    const text = copy[model.mode]
    const incomplete = model.email.trim() === "" || model.password === "" || (signingUp && model.name.trim() === "")
    return h.main.class("signin").children(
      h.form.class("card stack").on("submit", SignInMessage.SubmittedSignIn()).children(
        h.div.class("landscape").attr("aria-hidden", "true"),
        h.h1.class("brand").children("Climb Log"),
        h.p.class("muted").children(text.title),
        signingUp &&
          h.label.children(
            "Name",
            Input(h, {
              props: { value: model.name },
              onUpdate: ({ value }) => SignInMessage.UpdatedName({ name: value }),
            }).attr("autocomplete", "name"),
          ),
        h.label.children(
          "Email",
          Input(h, {
            props: { value: model.email },
            onUpdate: ({ value }) => SignInMessage.UpdatedEmail({ email: value }),
          }).attr("type", "email").attr("autocomplete", "email"),
        ),
        h.label.children(
          "Password",
          Input(h, {
            props: { value: model.password },
            onUpdate: ({ value }) => SignInMessage.UpdatedPassword({ password: value }),
          })
            .attr("type", "password")
            .attr("autocomplete", signingUp ? "new-password" : "current-password"),
        ),
        Button(h, { props: { type: "submit", disabled: incomplete || pending } })
          .class("primary").children(pending ? text.pending : text.submit),
        model.error !== null && h.p.attr("role", "alert").children(model.error),
        Button(h, { onPress: SignInMessage.ClickedSwitchMode() }).class("link").children(text.switchTo),
      ),
    )
  },
}).pipe(Component.provide(SendSignIn.layer))
