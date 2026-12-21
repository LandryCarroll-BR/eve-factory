import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { AuthClient, AuthError, type AuthClientShape } from "../src/auth.ts"
import { SignIn } from "../src/SignIn.ts"

/** A Better Auth client that refuses every sign-in and sign-up with `message`, recording what it was sent. */
const refusing = (message: string) => {
  const sent: Array<{ call: string; input: unknown }> = []
  const refuse = (call: string) => (input: unknown) =>
    Effect.suspend(() => {
      sent.push({ call, input })
      return Effect.fail(new AuthError({ message }))
    })
  const client: AuthClientShape = {
    getSession: Effect.succeed(null),
    signIn: refuse("signIn"),
    signUp: refuse("signUp"),
    signOut: Effect.void,
  }
  return { sent, layer: Layer.mergeAll(TestHost.layer(), Layer.succeed(AuthClient, client)) }
}

const button = (name: string) => HtmlLocator.role("button", { name })

it.live("switches to creating an account, which asks for a name", () => {
  const { layer } = refusing("unused")
  return Effect.gen(function* () {
    const play = yield* HtmlPlay.make(SignIn, {})
    yield* play.expect(HtmlLocator.label("Name")).toHaveCount(0)
    yield* play.expect(HtmlLocator.label("Password")).toHaveAttribute("autocomplete", "current-password")
    yield* play.click(button("Create an account"))
    yield* play.expect(HtmlLocator.label("Name")).toHaveCount(1)
    yield* play.expect(HtmlLocator.label("Password")).toHaveAttribute("autocomplete", "new-password")
    yield* play.expect(button("Create account")).toHaveCount(1)
    yield* play.click(button("I have an account"))
    yield* play.expect(HtmlLocator.label("Name")).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide(layer))
})

it.live("shows why Better Auth refused the sign-in", () => {
  const { layer, sent } = refusing("Invalid email or password")
  return Effect.gen(function* () {
    const play = yield* HtmlPlay.make(SignIn, {})
    yield* play.type(HtmlLocator.label("Email"), " sam@climb.test ")
    yield* play.type(HtmlLocator.label("Password"), "wrong-password")
    yield* play.click(button("Sign in"))
    yield* play.expect(HtmlLocator.role("alert")).toHaveText("Invalid email or password")
    expect(sent).toEqual([{ call: "signIn", input: { email: "sam@climb.test", password: "wrong-password" } }])
  }).pipe(Effect.scoped, Effect.provide(layer))
})
